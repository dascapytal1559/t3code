/**
 * The seat's conversations and what it owes. T3 names the run that starts each new conversation
 * in the seat's thread, and the record counts them, so a request the seat took on in an older
 * conversation shows as nobody's. Due times pass by the record's own timer; T3 sends the wake.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import {
  type AttemptListing,
  listAttempts,
  listRestarts,
  type RestartListing,
  type SeatListing,
  seatAgent,
} from "./attempts.ts";
import type { RestartItem, WorkCommandOf, WorkRefused } from "./commands.ts";
import type { AgentRow, RequestRow } from "./model.ts";
import { type AttemptHold, attemptHolds } from "./reports.ts";
import { type CommandContext, type CommandResult, refuse } from "./tasks.ts";

type SeatCommand = WorkCommandOf<"seat.session" | "request.claim" | "request.fall-due">;

const liveSeat = Effect.fnUntraced(function* (ctx: CommandContext) {
  const rows = yield* ctx.sql<AgentRow>`
    SELECT * FROM agents WHERE kind = 'coordinator' AND retired_at IS NULL
  `;
  return rows[0];
});

const openRequest = Effect.fnUntraced(function* (ctx: CommandContext, id: number) {
  const rows = yield* ctx.sql<RequestRow>`
    SELECT * FROM requests WHERE id = ${id} AND resolved_at IS NULL
  `;
  return rows[0] ?? (yield* refuse("no-open-request", `There is no open request ${id}.`));
});

export const applySeatCommand = Effect.fnUntraced(function* (
  ctx: CommandContext,
  command: SeatCommand,
): Effect.fn.Return<CommandResult, WorkRefused | SqlError.SqlError> {
  const { sql } = ctx;
  switch (command.type) {
    case "seat.session": {
      const seat = yield* liveSeat(ctx);
      if (seat === undefined || seat.thread_id !== command.threadId) return { changed: false };
      if (seat.session_run === command.runId) {
        return { generation: seat.generation, changed: false };
      }
      // The first run T3 names started the conversation the seat registered in.
      const generation = seat.session_run === null ? seat.generation : seat.generation + 1;
      yield* sql`
        UPDATE agents SET generation = ${generation}, session_run = ${command.runId}
        WHERE id = ${seat.id}
      `;
      return { generation, changed: generation !== seat.generation };
    }
    case "request.claim": {
      const seat = yield* liveSeat(ctx);
      if (seat === undefined) {
        return yield* refuse("no-seat", "No seat is registered to take the request on.");
      }
      const request = yield* openRequest(ctx, command.id);
      if (request.leased_to_generation === seat.generation) {
        return { id: request.id, generation: seat.generation, claimed: false };
      }
      yield* sql`
        UPDATE requests SET leased_to_generation = ${seat.generation}, claimed_at = ${ctx.at}
        WHERE id = ${request.id}
      `;
      return { id: request.id, generation: seat.generation, claimed: true };
    }
    case "request.fall-due": {
      // A request met since the timer read it is left alone.
      const fell = yield* sql<{ readonly id: number }>`
        UPDATE requests SET fell_due_at = ${ctx.at}
        WHERE id = ${command.id} AND resolved_at IS NULL AND due_at = ${command.dueAt}
          AND fell_due_at IS NULL
        RETURNING id
      `;
      return { id: command.id, fell: fell.length > 0 };
    }
  }
});

export interface RequestListing {
  readonly id: number;
  readonly kind: RequestRow["kind"];
  readonly key: string;
  readonly slug: string | null;
  readonly detail: string;
  readonly openedAt: string;
  readonly dueAt: string | null;
  readonly fellDueAt: string | null;
  readonly claimedAt: string | null;
  readonly leasedToGeneration: number | null;
}

const requestListing = (row: RequestRow & { readonly slug: string | null }): RequestListing => ({
  id: row.id,
  kind: row.kind,
  key: row.key,
  slug: row.slug,
  detail: row.detail,
  openedAt: row.opened_at,
  dueAt: row.due_at,
  fellDueAt: row.fell_due_at,
  claimedAt: row.claimed_at,
  leasedToGeneration: row.leased_to_generation,
});

const openRequests = Effect.fnUntraced(function* (where: "all" | "fell-due") {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RequestRow & { readonly slug: string | null }>`
    SELECT requests.*, tasks.slug FROM requests LEFT JOIN tasks ON tasks.id = requests.task_id
    WHERE requests.resolved_at IS NULL
      AND ${where === "fell-due" ? sql`requests.fell_due_at IS NOT NULL` : sql`1 = 1`}
    ORDER BY requests.id
  `;
  return rows.map(requestListing);
});

/** The open requests whose due time has passed by the record's timer: each owes the seat a wake. */
export const dueRequests = Effect.fn("WorkEngine.dueRequests")(function* () {
  return yield* openRequests("fell-due");
});

/** The open request whose due time comes first and has not been seen to pass, for the timer. */
export const nextDue = Effect.fn("WorkEngine.nextDue")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly id: number; readonly due_at: string }>`
    SELECT id, due_at FROM requests
    WHERE resolved_at IS NULL AND due_at IS NOT NULL AND fell_due_at IS NULL
  `;
  // Instants are compared as times: their text differs in its fraction of a second.
  const [first] = rows.toSorted((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
  return first === undefined ? null : { id: first.id, dueAt: first.due_at };
});

export interface SeatDigest {
  readonly seat: SeatListing | null;
  /** Taken on in an older conversation of the seat, so nobody holds them now. */
  readonly unclaimed: ReadonlyArray<RequestListing>;
  /** Due by now, and not in `unclaimed`. */
  readonly due: ReadonlyArray<RequestListing>;
  /** Every other open request. */
  readonly open: ReadonlyArray<RequestListing>;
  readonly attempts: ReadonlyArray<
    AttemptListing &
      Pick<AttemptHold, "hold" | "report"> & {
        /** What the last server start found for it, if it did not leave it alone. */
        readonly lastRestart: RestartItem | null;
      }
  >;
  readonly lastRestart: RestartListing | null;
}

/** What a new conversation of the seat starts from, in one read. */
export const seatDigest = Effect.fn("WorkEngine.seatDigest")(function* () {
  const seat = (yield* seatAgent()) ?? null;
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
  const requests = yield* openRequests("all");
  const unclaimed = requests.filter(
    (request) =>
      seat !== null &&
      request.leasedToGeneration !== null &&
      request.leasedToGeneration < seat.generation,
  );
  const due = requests.filter(
    (request) =>
      !unclaimed.includes(request) && request.dueAt !== null && Date.parse(request.dueAt) <= nowMs,
  );
  const [lastRestart] = yield* listRestarts({ limit: 1 });
  const found = (attempt: string) =>
    lastRestart?.items.findLast((item) => item.attempt === attempt) ?? null;
  const holds = yield* attemptHolds();
  return {
    seat,
    unclaimed,
    due,
    open: requests.filter((request) => !unclaimed.includes(request) && !due.includes(request)),
    attempts: (yield* listAttempts()).map((attempt) => {
      const held = holds.find((row) => row.id === attempt.id)!;
      return { ...attempt, hold: held.hold, report: held.report, lastRestart: found(attempt.id) };
    }),
    lastRestart: lastRestart ?? null,
  } satisfies SeatDigest;
});
