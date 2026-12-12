/**
 * Attempts and the seat. An attempt is one try at one task by one agent in one thread; the seat
 * is the coordinator that hears about them. The server's start-up pass reads these to know which
 * threads are workers, and records what it did for each.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import {
  RestartItem,
  type WorkCommandOf,
  type WorkCommandType,
  type WorkRefused,
} from "./commands.ts";
import type { AgentRow, AttemptRow, ServerStartRow, TaskRow } from "./model.ts";
import {
  activeWaits,
  type CommandContext,
  type CommandResult,
  nextRank,
  openTask,
  refuse,
} from "./tasks.ts";

type AttemptCommandType = Exclude<
  Extract<WorkCommandType, `${"agent" | "attempt" | "restart"}.${string}`>,
  "attempt.observe" | "attempt.lapse"
>;
type AttemptCommand = WorkCommandOf<AttemptCommandType>;

const RestartItems = Schema.fromJsonString(Schema.Array(RestartItem));
const encodeItems = Schema.encodeEffect(RestartItems);
const decodeItems = Schema.decodeEffect(RestartItems);

export const findAttempt = Effect.fnUntraced(function* (ctx: CommandContext, id: string) {
  const rows = yield* ctx.sql<AttemptRow>`SELECT * FROM attempts WHERE id = ${id}`;
  const attempt = rows[0];
  if (attempt === undefined) {
    return yield* refuse("no-such-attempt", `There is no attempt "${id}".`);
  }
  return attempt;
});

const openAttempt = Effect.fnUntraced(function* (ctx: CommandContext, id: string) {
  const attempt = yield* findAttempt(ctx, id);
  if (attempt.closed_at !== null) {
    return yield* refuse(
      "attempt-closed",
      `Attempt "${id}" already ended (${attempt.outcome}). Open a new one for the next worker.`,
    );
  }
  return attempt;
});

const openAttemptOfTask = Effect.fnUntraced(function* (ctx: CommandContext, taskId: number) {
  const rows = yield* ctx.sql<AttemptRow>`
    SELECT * FROM attempts WHERE task_id = ${taskId} AND closed_at IS NULL
  `;
  return rows[0];
});

export const openAttemptOfThread = Effect.fnUntraced(function* (
  ctx: CommandContext,
  threadId: string,
) {
  const rows = yield* ctx.sql<AttemptRow>`
    SELECT * FROM attempts WHERE thread_id = ${threadId} AND closed_at IS NULL
  `;
  return rows[0];
});

/** A task an agent may start work on: open, not an idea, not set aside, with no worker on it. */
const startableTask = Effect.fnUntraced(function* (ctx: CommandContext, slug: string) {
  const task = yield* openTask(ctx, slug);
  if (task.kind === "idea") {
    return yield* refuse(
      "idea-never-starts",
      `"${task.slug}" is an idea. Change its kind once the user asks for it, then start it.`,
    );
  }
  if ((yield* activeWaits(ctx, task.id)).some((wait) => wait.kind === "parked")) {
    return yield* refuse("parked", `"${task.slug}" is parked. Unpark it before starting it.`);
  }
  const current = yield* openAttemptOfTask(ctx, task.id);
  return { task, current };
});

/** Attempt numbers run on per name, so a launch key is never used twice, even by a later task. */
const nextAttempt = Effect.fnUntraced(function* (ctx: CommandContext, slug: string) {
  const rows = yield* ctx.sql<{ readonly n: number }>`
    SELECT COALESCE(MAX(attempts.n), 0) + 1 AS n
    FROM attempts JOIN tasks ON tasks.id = attempts.task_id
    WHERE tasks.slug = ${slug}
  `;
  const n = rows[0]!.n;
  return { n, id: `${slug}#${n}` };
});

const markInFlight = Effect.fnUntraced(function* (ctx: CommandContext, task: TaskRow) {
  if (task.state === "in_flight") return;
  yield* ctx.sql`
    UPDATE tasks SET state = 'in_flight', rank = ${yield* nextRank(ctx)} WHERE id = ${task.id}
  `;
});

const threadTaken = Effect.fnUntraced(function* (
  ctx: CommandContext,
  threadId: string,
  attemptId: string | null,
) {
  const holder = yield* openAttemptOfThread(ctx, threadId);
  if (holder !== undefined && holder.id !== attemptId) {
    return yield* refuse(
      "thread-has-attempt",
      `Thread ${threadId} is already attempt "${holder.id}". Close that one first.`,
    );
  }
  const seat = yield* ctx.sql`
    SELECT 1 FROM agents WHERE thread_id = ${threadId} AND retired_at IS NULL
  `;
  if (seat.length > 0) {
    return yield* refuse("thread-is-seat", `Thread ${threadId} is the seat, not a worker.`);
  }
});

/** A finished task has no worker on it, so its open attempt ends with it. */
export const closeAttemptOfTask = Effect.fnUntraced(function* (
  ctx: CommandContext,
  taskId: number,
) {
  yield* ctx.sql`
    UPDATE attempts SET closed_at = ${ctx.at}, outcome = 'done'
    WHERE task_id = ${taskId} AND closed_at IS NULL
  `;
});

/** Whether a task ever had a worker: such a task is closed, never removed. */
export const hasAttempts = Effect.fnUntraced(function* (ctx: CommandContext, taskId: number) {
  const rows = yield* ctx.sql`SELECT 1 FROM attempts WHERE task_id = ${taskId} LIMIT 1`;
  return rows.length > 0;
});

export const applyAttemptCommand = Effect.fnUntraced(function* (
  ctx: CommandContext,
  command: AttemptCommand,
): Effect.fn.Return<CommandResult, WorkRefused | SqlError.SqlError> {
  const { sql } = ctx;
  switch (command.type) {
    case "agent.register": {
      const live = yield* sql<AgentRow>`SELECT * FROM agents WHERE retired_at IS NULL`;
      const same = live.find((agent) => agent.id === command.id);
      if (same?.thread_id === command.threadId) {
        if (command.wakes !== undefined && command.wakes !== same.wakes) {
          yield* sql`UPDATE agents SET wakes = ${command.wakes} WHERE id = ${same.id}`;
        }
        return { id: command.id, threadId: same.thread_id, generation: same.generation };
      }
      const rival = live.find((agent) => agent.id !== command.id && agent.kind === command.kind);
      if (rival !== undefined) {
        return yield* refuse(
          "seat-taken",
          `"${rival.id}" is the ${rival.kind} now. Retire it before registering "${command.id}".`,
        );
      }
      const worker = yield* openAttemptOfThread(ctx, command.threadId);
      if (worker !== undefined) {
        return yield* refuse(
          "thread-has-attempt",
          `Thread ${command.threadId} is attempt "${worker.id}", a worker, so it cannot be the seat.`,
        );
      }
      // Registering again names the thread the seat moved to, a new conversation; the event log
      // keeps the old one.
      const [registered] = yield* sql<{ readonly generation: number }>`
        INSERT INTO agents (id, kind, thread_id, registered_at, wakes)
        VALUES (
          ${command.id}, ${command.kind}, ${command.threadId}, ${ctx.at},
          ${command.wakes ?? "every-start"}
        )
        ON CONFLICT (id) DO UPDATE SET
          kind = excluded.kind, thread_id = excluded.thread_id,
          registered_at = excluded.registered_at, retired_at = NULL,
          generation = agents.generation + 1, session_run = NULL,
          wakes = ${command.wakes === undefined ? sql`agents.wakes` : sql`excluded.wakes`}
        RETURNING generation
      `;
      return { id: command.id, threadId: command.threadId, generation: registered!.generation };
    }
    case "agent.retire": {
      const retired = yield* sql`
        UPDATE agents SET retired_at = ${ctx.at}
        WHERE id = ${command.id} AND retired_at IS NULL
        RETURNING id
      `;
      if (retired.length === 0) {
        return yield* refuse("no-such-agent", `No agent "${command.id}" is registered.`);
      }
      return { id: command.id };
    }
    case "attempt.open": {
      const { task, current } = yield* startableTask(ctx, command.slug);
      if (current !== undefined) {
        return yield* refuse(
          "already-has-attempt",
          `"${task.slug}" already has attempt "${current.id}". Close it before opening another.`,
        );
      }
      const { n, id } = yield* nextAttempt(ctx, task.slug);
      yield* sql`
        INSERT INTO attempts (id, task_id, n, origin, opened_at)
        VALUES (${id}, ${task.id}, ${n}, 'spawn', ${ctx.at})
      `;
      yield* markInFlight(ctx, task);
      return { id, slug: task.slug, n };
    }
    case "attempt.adopt": {
      const { task, current } = yield* startableTask(ctx, command.slug);
      if (current !== undefined) {
        if (current.thread_id === command.threadId) return { id: current.id, slug: task.slug };
        return yield* refuse(
          "already-has-attempt",
          `"${task.slug}" already has attempt "${current.id}"${current.thread_id === null ? "" : ` in thread ${current.thread_id}`}.`,
        );
      }
      yield* threadTaken(ctx, command.threadId, null);
      const { n, id } = yield* nextAttempt(ctx, task.slug);
      yield* sql`
        INSERT INTO attempts (id, task_id, n, origin, thread_id, opened_at, bound_at)
        VALUES (${id}, ${task.id}, ${n}, 'adopted', ${command.threadId}, ${ctx.at}, ${ctx.at})
      `;
      yield* markInFlight(ctx, task);
      return { id, slug: task.slug, n };
    }
    case "attempt.bind": {
      const attempt = yield* openAttempt(ctx, command.id);
      if (attempt.thread_id === command.threadId) return { id: attempt.id };
      if (attempt.thread_id !== null) {
        return yield* refuse(
          "attempt-bound",
          `Attempt "${attempt.id}" is thread ${attempt.thread_id}. A new agent is a new attempt.`,
        );
      }
      yield* threadTaken(ctx, command.threadId, attempt.id);
      yield* sql`
        UPDATE attempts SET thread_id = ${command.threadId}, bound_at = ${ctx.at}
        WHERE id = ${attempt.id}
      `;
      return { id: attempt.id };
    }
    case "attempt.close": {
      const attempt = yield* openAttempt(ctx, command.id);
      yield* sql`
        UPDATE attempts SET closed_at = ${ctx.at}, outcome = ${command.outcome}
        WHERE id = ${attempt.id}
      `;
      // A launch rolled back leaves no worker on the task, so its work goes back in the queue.
      if (command.outcome === "abandoned") {
        yield* sql`
          UPDATE tasks SET state = 'queued', rank = ${yield* nextRank(ctx)}
          WHERE id = ${attempt.task_id} AND state = 'in_flight'
        `;
      }
      return { id: attempt.id, outcome: command.outcome };
    }
    case "attempt.lost": {
      const attempt = yield* findAttempt(ctx, command.id);
      const existing = yield* sql<{ readonly id: number }>`
        SELECT id FROM requests
        WHERE kind = 'attempt-lost' AND key = ${attempt.id} AND resolved_at IS NULL
      `;
      if (existing[0] !== undefined) return { id: existing[0].id, opened: false };
      if (attempt.closed_at !== null) return { opened: false };
      const inserted = yield* sql<{ readonly id: number }>`
        INSERT INTO requests (kind, key, task_id, detail, opened_at)
        VALUES ('attempt-lost', ${attempt.id}, ${attempt.task_id}, ${command.detail}, ${ctx.at})
        RETURNING id
      `;
      return { id: inserted[0]!.id, opened: true };
    }
    case "restart.record": {
      // One row per server start; a later call adds what was decided after the start-up pass.
      const prior = yield* sql<ServerStartRow>`
        SELECT * FROM server_starts WHERE started_at = ${command.startedAt}
      `;
      const before =
        prior[0] === undefined ? [] : yield* decodeItems(prior[0].outcome).pipe(Effect.orDie);
      const outcome = yield* encodeItems([...before, ...command.items]).pipe(Effect.orDie);
      yield* sql`
        INSERT INTO server_starts (started_at, reconciled_at, requested, outcome)
        VALUES (${command.startedAt}, ${ctx.at}, ${command.requested ? 1 : 0}, ${outcome})
        ON CONFLICT (started_at) DO UPDATE SET outcome = excluded.outcome
      `;
      return { startedAt: command.startedAt, items: before.length + command.items.length };
    }
  }
});

export interface AttemptListing {
  readonly id: string;
  readonly slug: string;
  readonly n: number;
  readonly origin: AttemptRow["origin"];
  readonly threadId: string | null;
  readonly openedAt: string;
  readonly boundAt: string | null;
  readonly closedAt: string | null;
  readonly outcome: AttemptRow["outcome"];
}

const listingOf = (row: AttemptRow & { readonly slug: string }): AttemptListing => ({
  id: row.id,
  slug: row.slug,
  n: row.n,
  origin: row.origin,
  threadId: row.thread_id,
  openedAt: row.opened_at,
  boundAt: row.bound_at,
  closedAt: row.closed_at,
  outcome: row.outcome,
});

/** Open attempts oldest first; with `all`, the closed ones too, newest first after them. */
export const listAttempts = Effect.fn("WorkEngine.listAttempts")(function* (
  options: { readonly all?: boolean; readonly limit?: number } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<AttemptRow & { readonly slug: string }>`
    SELECT attempts.*, tasks.slug FROM attempts JOIN tasks ON tasks.id = attempts.task_id
    WHERE ${options.all === true ? sql`1 = 1` : sql`attempts.closed_at IS NULL`}
    ORDER BY (attempts.closed_at IS NULL) DESC,
      CASE WHEN attempts.closed_at IS NULL THEN attempts.rowid END ASC,
      attempts.closed_at DESC, attempts.rowid DESC
    LIMIT ${options.limit ?? 500}
  `;
  return rows.map(listingOf);
});

export interface SeatListing {
  readonly id: string;
  readonly threadId: string;
  readonly registeredAt: string;
  /** Which conversation of the seat this is, counted from one. */
  readonly generation: number;
  /** The T3 run that started it, once T3 has named one. */
  readonly sessionRun: string | null;
  readonly wakes: AgentRow["wakes"];
}

/** The live coordinator, if one is registered. */
export const seatAgent = Effect.fn("WorkEngine.seatAgent")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<AgentRow>`
    SELECT * FROM agents WHERE kind = 'coordinator' AND retired_at IS NULL
  `;
  const row = rows[0];
  return row === undefined
    ? undefined
    : ({
        id: row.id,
        threadId: row.thread_id,
        registeredAt: row.registered_at,
        generation: row.generation,
        sessionRun: row.session_run,
        wakes: row.wakes,
      } satisfies SeatListing);
});

export interface RestartRoster {
  readonly seat: SeatListing | null;
  /** Open attempts only. */
  readonly attempts: ReadonlyArray<AttemptListing>;
}

/** What a server start's pass needs from the record, in one read. */
export const restartRoster = Effect.fn("WorkEngine.restartRoster")(function* () {
  const seat = yield* seatAgent();
  return { seat: seat ?? null, attempts: yield* listAttempts() } satisfies RestartRoster;
});

export interface RestartListing {
  readonly startedAt: string;
  readonly reconciledAt: string;
  readonly requested: boolean;
  readonly items: ReadonlyArray<RestartItem>;
}

/** Server starts the pass recorded, newest first. */
export const listRestarts = Effect.fn("WorkEngine.listRestarts")(function* (
  options: { readonly limit?: number } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<ServerStartRow>`
    SELECT * FROM server_starts ORDER BY started_at DESC LIMIT ${options.limit ?? 20}
  `;
  return yield* Effect.forEach(rows, (row) =>
    decodeItems(row.outcome).pipe(
      Effect.orDie,
      Effect.map((items): RestartListing => ({
        startedAt: row.started_at,
        reconciledAt: row.reconciled_at,
        requested: row.requested === 1,
        items,
      })),
    ),
  );
});
