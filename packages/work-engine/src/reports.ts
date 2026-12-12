/**
 * Workers' reports, and who each open attempt waits on. A worker says where its task stands; T3
 * says what the worker's thread is doing; the record works out who holds the attempt from those
 * and its own rows, at the time it is asked. Nobody holding it for the lapse time is a lapse: the
 * first nudges the worker, the next asks the seat.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { findAttempt, openAttemptOfThread } from "./attempts.ts";
import type { WorkCommandOf, WorkRefused } from "./commands.ts";
import {
  type AttemptRow,
  type Holder,
  instantText,
  LAPSE_AFTER_MS,
  type ReportRow,
  type T3State,
} from "./model.ts";
import { type CommandContext, type CommandResult, refuse } from "./tasks.ts";

type ReportCommand = WorkCommandOf<
  "report.add" | "report.import" | "attempt.observe" | "attempt.lapse"
>;

/** Why an attempt is held, or by nobody: what T3 saw, the worker's wait, or the record's rows. */
export type HoldReason =
  | "running"
  | "waiting-outside"
  | "unseen"
  | "continuing"
  | "usage-limit"
  | "request"
  | "asking"
  | "snoozed"
  | "decision"
  | "waiting-on-captain"
  | "idle"
  | "archived"
  | "gone"
  | "no-thread";

export interface Hold {
  readonly holder: Holder;
  readonly reason: HoldReason;
  /** When this hold began; for nobody, when the last hold ended. */
  readonly since: string;
  /** When it ends by itself, if it does. */
  readonly until: string | null;
}

interface HoldFacts {
  readonly attempt: AttemptRow;
  readonly report: ReportRow | undefined;
  readonly requestOpenSince: string | null;
  readonly requestEndedAt: string | null;
  readonly decisionOpenSince: string | null;
  readonly decisionEndedAt: string | null;
}

const millis = (text: string | null | undefined) => {
  const parsed = text == null ? Number.NaN : Date.parse(text);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
};

/** Whether what T3 saw holds the attempt at `nowMs`. */
const t3Holds = (state: T3State | null, until: string | null, nowMs: number) =>
  state === "running" ||
  state === "asking" ||
  state === "continuing" ||
  ((state === "usage-limit" || state === "snoozed") && millis(until) > nowMs);

/** Who holds an attempt at `nowMs`, in the order the plan names them. */
export const holdOf = (facts: HoldFacts, nowMs: number): Hold => {
  const { attempt, report } = facts;
  const state = attempt.t3_state;
  const live = (until: string | null) => millis(until) > nowMs;
  const held = (holder: Holder, reason: HoldReason, since: string, until: string | null = null) =>
    ({ holder, reason, since, until }) satisfies Hold;
  const t3Since = attempt.t3_since ?? attempt.opened_at;
  if (state === "running") return held("worker", "running", t3Since);
  if (report?.wait_kind === "external" && live(report.wait_until)) {
    return held("worker", "waiting-outside", report.at, report.wait_until);
  }
  if (attempt.thread_id !== null && state === null) {
    return held("t3", "unseen", attempt.bound_at ?? attempt.opened_at);
  }
  if (state === "continuing") return held("t3", "continuing", t3Since);
  if (state === "usage-limit" && live(attempt.t3_until)) {
    return held("t3", "usage-limit", t3Since, attempt.t3_until);
  }
  if (facts.requestOpenSince !== null) return held("firstmate", "request", facts.requestOpenSince);
  if (state === "asking") return held("captain", "asking", t3Since);
  if (state === "snoozed" && live(attempt.t3_until)) {
    return held("captain", "snoozed", t3Since, attempt.t3_until);
  }
  if (facts.decisionOpenSince !== null) {
    return held("captain", "decision", facts.decisionOpenSince);
  }
  if (report?.wait_kind === "captain") return held("captain", "waiting-on-captain", report.at);
  const ended = Math.max(
    millis(attempt.bound_at ?? attempt.opened_at),
    millis(attempt.t3_since),
    millis(attempt.t3_until),
    millis(report?.at),
    millis(report?.wait_until),
    millis(facts.requestEndedAt),
    millis(facts.decisionEndedAt),
  );
  const reason: HoldReason =
    attempt.thread_id === null
      ? "no-thread"
      : state === "archived" || state === "gone"
        ? state
        : "idle";
  return held("nobody", reason, instantText(ended));
};

/** When nobody's hold would lapse if nothing changes, unless it already lapsed. */
const lapseAt = (attempt: AttemptRow, hold: Hold) => {
  if (hold.holder === "nobody") {
    return attempt.lapsed_since === hold.since
      ? null
      : { since: hold.since, at: millis(hold.since) + LAPSE_AFTER_MS };
  }
  // A hold that ends by itself leaves nobody holding from its end.
  if (hold.until === null) return null;
  const since = instantText(millis(hold.until));
  return { since, at: millis(hold.until) + LAPSE_AFTER_MS };
};

/** Every open attempt with what decides its hold, in a few reads. */
const loadFacts = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const attempts = yield* sql<AttemptRow & { readonly slug: string }>`
    SELECT attempts.*, tasks.slug FROM attempts JOIN tasks ON tasks.id = attempts.task_id
    WHERE attempts.closed_at IS NULL ORDER BY attempts.rowid
  `;
  const reports = yield* sql<ReportRow>`
    SELECT * FROM reports WHERE id IN (
      SELECT MAX(reports.id) FROM reports JOIN attempts ON attempts.id = reports.attempt_id
      WHERE attempts.closed_at IS NULL GROUP BY reports.attempt_id
    )
  `;
  // A worker's report or lapse names its attempt; a promise or follow-up names its task.
  const requests = yield* sql<{
    readonly attempt_id: string;
    readonly open_since: string | null;
    readonly ended_at: string | null;
  }>`
    SELECT attempts.id AS attempt_id,
      MIN(CASE WHEN requests.resolved_at IS NULL THEN requests.opened_at END) AS open_since,
      MAX(requests.resolved_at) AS ended_at
    FROM attempts JOIN requests ON
      (requests.kind IN ('report', 'attempt-lost') AND requests.key = attempts.id)
      OR (requests.kind IN ('promise', 'follow-up') AND requests.task_id = attempts.task_id)
    WHERE attempts.closed_at IS NULL GROUP BY attempts.id
  `;
  const decisions = yield* sql<{
    readonly attempt_id: string;
    readonly open_since: string | null;
    readonly ended_at: string | null;
  }>`
    SELECT attempts.id AS attempt_id,
      MAX(CASE WHEN decisions.state = 'open'
        THEN COALESCE(decisions.asked_at, attempts.opened_at) END) AS open_since,
      MAX(CASE decisions.state
        WHEN 'answered' THEN decisions.answered_at WHEN 'closed' THEN decisions.closed_at END)
        AS ended_at
    FROM attempts JOIN decisions ON decisions.task_id = attempts.task_id
    WHERE attempts.closed_at IS NULL GROUP BY attempts.id
  `;
  return attempts.map((attempt) => {
    const request = requests.find((row) => row.attempt_id === attempt.id);
    const decision = decisions.find((row) => row.attempt_id === attempt.id);
    return {
      attempt,
      report: reports.find((row) => row.attempt_id === attempt.id),
      requestOpenSince: request?.open_since ?? null,
      requestEndedAt: request?.ended_at ?? null,
      decisionOpenSince: decision?.open_since ?? null,
      decisionEndedAt: decision?.ended_at ?? null,
    } satisfies HoldFacts & { readonly attempt: { readonly slug: string } };
  });
});

const sameReport = (row: ReportRow, command: WorkCommandOf<"report.add" | "report.import">) =>
  row.state === command.state &&
  row.line === command.line &&
  row.key === (command.key ?? null) &&
  row.commit_sha === (command.commit ?? null) &&
  row.switch_ons === (command.switchOns ?? null) &&
  row.wait_kind === (command.wait?.kind ?? null) &&
  row.wait_until === (command.wait?.until ?? null);

const checkWait = Effect.fnUntraced(function* (
  command: WorkCommandOf<"report.add" | "report.import">,
) {
  const wait = command.wait;
  if (wait === undefined) return;
  if (command.state !== "working") {
    return yield* refuse(
      "wait-only-when-working",
      `A ${command.state} report asks the seat already; only a working report declares a wait.`,
    );
  }
  if (wait.kind === "external" && wait.until === undefined) {
    return yield* refuse(
      "external-wait-needs-until",
      "A wait on something outside needs `until`: the time to look again if it has not come.",
    );
  }
  if (wait.kind === "captain" && wait.until !== undefined) {
    return yield* refuse(
      "captain-wait-has-no-until",
      "A wait on the captain lasts until your next report; leave `until` out.",
    );
  }
});

const latestReport = Effect.fnUntraced(function* (ctx: CommandContext, attemptId: string) {
  const rows = yield* ctx.sql<ReportRow>`
    SELECT * FROM reports WHERE attempt_id = ${attemptId} ORDER BY id DESC LIMIT 1
  `;
  return rows[0];
});

const insertReport = Effect.fnUntraced(function* (
  ctx: CommandContext,
  attemptId: string,
  door: ReportRow["door"],
  at: string,
  command: WorkCommandOf<"report.add" | "report.import">,
) {
  const [inserted] = yield* ctx.sql<{ readonly id: number }>`
    INSERT INTO reports (
      attempt_id, at, door, state, line, key, commit_sha, switch_ons, wait_kind, wait_until
    ) VALUES (
      ${attemptId}, ${at}, ${door}, ${command.state}, ${command.line}, ${command.key ?? null},
      ${command.commit ?? null}, ${command.switchOns ?? null}, ${command.wait?.kind ?? null},
      ${command.wait?.until ?? null}
    )
    RETURNING id
  `;
  return inserted!.id;
});

/** Opens a request the seat is woken for at once: it is due as it opens. */
const openDueRequest = Effect.fnUntraced(function* (
  ctx: CommandContext,
  kind: "report" | "attempt-lost",
  attempt: AttemptRow,
  detail: string,
) {
  const [inserted] = yield* ctx.sql<{ readonly id: number }>`
    INSERT INTO requests (kind, key, task_id, detail, opened_at, due_at, fell_due_at)
    VALUES (
      ${kind}, ${attempt.id}, ${attempt.task_id}, ${detail}, ${ctx.at}, ${ctx.at}, ${ctx.at}
    )
    RETURNING id
  `;
  return inserted!.id;
});

/** A worker that said it stopped has nothing to add to a nudge. */
const saidItStopped = (report: ReportRow | undefined) =>
  report !== undefined && report.state !== "working";

const lapseDetail = (attempt: AttemptRow, hold: Hold, report: ReportRow | undefined) => {
  switch (hold.reason) {
    case "no-thread":
      return `${attempt.id} has had no thread since ${attempt.opened_at}: its launch never named one`;
    case "archived":
      return `${attempt.id}'s thread was archived, and nobody has held it since ${hold.since}`;
    case "gone":
      return `${attempt.id}'s thread is gone, and nobody has held it since ${hold.since}`;
    default:
      return saidItStopped(report)
        ? `${attempt.id} reported ${report!.state} at ${report!.at} (${report!.line}), and nobody has held it since ${hold.since}`
        : `${attempt.id} was nudged at ${attempt.nudged_since ?? hold.since}, and nobody has held it since ${hold.since}`;
  }
};

export const applyReportCommand = Effect.fnUntraced(function* (
  ctx: CommandContext,
  command: ReportCommand,
): Effect.fn.Return<CommandResult, WorkRefused | SqlError.SqlError> {
  const { sql } = ctx;
  switch (command.type) {
    case "report.add": {
      const attempt = yield* openAttemptOfThread(ctx, command.threadId);
      if (attempt === undefined) {
        return yield* refuse(
          "no-open-attempt",
          `Thread ${command.threadId} is not working on a task in the work record, so it has nothing to report. Only a worker started for a task reports.`,
        );
      }
      yield* checkWait(command);
      const latest = yield* latestReport(ctx, attempt.id);
      const pending = yield* sql<{ readonly id: number }>`
        SELECT id FROM requests
        WHERE kind = 'report' AND key = ${attempt.id} AND resolved_at IS NULL
      `;
      // Said again while the seat still has it, a report changes nothing.
      if (
        latest !== undefined &&
        sameReport(latest, command) &&
        (command.state === "working" || pending.length > 0)
      ) {
        return { id: latest.id, attempt: attempt.id, recorded: false };
      }
      const id = yield* insertReport(ctx, attempt.id, "agent", ctx.at, command);
      // A wait outlasts the worker's turn, so the quiet after it ends earns a nudge again. A bare
      // `working` says nothing once its turn ends, and leaves the nudge standing.
      if (command.wait !== undefined) {
        yield* sql`UPDATE attempts SET nudged_since = NULL WHERE id = ${attempt.id}`;
      }
      yield* sql`
        UPDATE requests SET resolved_at = ${ctx.at}, resolution = ${`superseded by report ${id}`}
        WHERE kind = 'report' AND key = ${attempt.id} AND resolved_at IS NULL
      `;
      if (command.state === "working") return { id, attempt: attempt.id, recorded: true };
      const request = yield* openDueRequest(
        ctx,
        "report",
        attempt,
        `${attempt.id} ${command.state}: ${command.line}`,
      );
      return { id, attempt: attempt.id, recorded: true, request };
    }
    case "report.import": {
      const attempt = yield* findAttempt(ctx, command.attempt);
      if (attempt.closed_at !== null) {
        return yield* refuse("attempt-closed", `Attempt "${attempt.id}" already ended.`);
      }
      yield* checkWait(command);
      const own = yield* sql`
        SELECT 1 FROM reports WHERE attempt_id = ${attempt.id} AND door = 'agent' LIMIT 1
      `;
      if (own.length > 0) {
        return yield* refuse(
          "reports-itself",
          `Attempt "${attempt.id}" reports through the tool now; its status lines are no longer read.`,
        );
      }
      const latest = yield* latestReport(ctx, attempt.id);
      if (latest !== undefined && sameReport(latest, command)) {
        return { id: latest.id, attempt: attempt.id, recorded: false };
      }
      const id = yield* insertReport(ctx, attempt.id, "cli", command.at, command);
      return { id, attempt: attempt.id, recorded: true };
    }
    case "attempt.observe": {
      const attempt = yield* findAttempt(ctx, command.id);
      if (attempt.closed_at !== null) return { id: attempt.id, changed: false };
      const timed = command.state === "usage-limit" || command.state === "snoozed";
      if (timed !== (command.until !== undefined)) {
        return yield* refuse(
          "until-for-state",
          timed
            ? `A ${command.state} thread holds until a time: give \`until\`.`
            : `A ${command.state} thread does not hold until a time: leave \`until\` out.`,
        );
      }
      const until = command.until ?? null;
      const nowMs = millis(ctx.at);
      const same = attempt.t3_state === command.state && attempt.t3_until === until;
      const latest = (a: string, b: string) => (millis(b) > millis(a) ? b : a);
      // A hold that ended is over when T3 says so, not when the run behind it stopped: a restart
      // that cut a run gives its worker the full lapse time again.
      const heldUntil = t3Holds(attempt.t3_state, attempt.t3_until, nowMs)
        ? ctx.at
        : attempt.t3_until;
      const since = same
        ? latest(attempt.t3_since!, command.since)
        : heldUntil !== null && !t3Holds(command.state, until, nowMs)
          ? latest(command.since, heldUntil)
          : command.since;
      if (same && since === attempt.t3_since) return { id: attempt.id, changed: false };
      yield* sql`
        UPDATE attempts SET t3_state = ${command.state}, t3_since = ${since}, t3_until = ${until}
        WHERE id = ${attempt.id}
      `;
      return { id: attempt.id, changed: true };
    }
    case "attempt.lapse": {
      const attempt = yield* findAttempt(ctx, command.id);
      if (attempt.closed_at !== null) return { id: attempt.id, lapsed: false };
      const facts = (yield* loadFacts(sql)).find((row) => row.attempt.id === attempt.id)!;
      const nowMs = millis(ctx.at);
      const hold = holdOf(facts, nowMs);
      // The timer read the record a moment ago; anything since then decides again.
      if (
        hold.holder !== "nobody" ||
        millis(hold.since) !== millis(command.since) ||
        attempt.lapsed_since === hold.since ||
        millis(hold.since) + LAPSE_AFTER_MS > nowMs
      ) {
        return { id: attempt.id, lapsed: false };
      }
      if (hold.reason === "idle" && attempt.nudged_since === null && !saidItStopped(facts.report)) {
        yield* sql`
          UPDATE attempts SET lapsed_since = ${hold.since}, nudged_since = ${hold.since}
          WHERE id = ${attempt.id}
        `;
        return { id: attempt.id, lapsed: true, nudge: true };
      }
      yield* sql`UPDATE attempts SET lapsed_since = ${hold.since} WHERE id = ${attempt.id}`;
      const request = yield* openDueRequest(
        ctx,
        "attempt-lost",
        attempt,
        lapseDetail(attempt, hold, facts.report),
      );
      return { id: attempt.id, lapsed: true, request };
    }
  }
});

export interface ReportListing {
  readonly id: number;
  readonly at: string;
  readonly door: ReportRow["door"];
  readonly state: ReportRow["state"];
  readonly line: string;
  readonly key: string | null;
  readonly commit: string | null;
  readonly switchOns: string | null;
  readonly wait: { readonly kind: "external" | "captain"; readonly until: string | null } | null;
}

const reportListing = (row: ReportRow): ReportListing => ({
  id: row.id,
  at: row.at,
  door: row.door,
  state: row.state,
  line: row.line,
  key: row.key,
  commit: row.commit_sha,
  switchOns: row.switch_ons,
  wait: row.wait_kind === null ? null : { kind: row.wait_kind, until: row.wait_until },
});

export interface AttemptHold {
  readonly id: string;
  readonly slug: string;
  readonly threadId: string | null;
  readonly hold: Hold;
  readonly report: ReportListing | null;
  readonly seen: {
    readonly state: T3State;
    readonly since: string;
    readonly until: string | null;
  } | null;
  /** The stretch of nobody its worker was last nudged for, while that is its latest lapse. */
  readonly nudgeFor: string | null;
}

/** Every open attempt, oldest first, with who holds it now. */
export const attemptHolds = Effect.fn("WorkEngine.attemptHolds")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
  return (yield* loadFacts(sql)).map((facts): AttemptHold => ({
    id: facts.attempt.id,
    slug: facts.attempt.slug,
    threadId: facts.attempt.thread_id,
    hold: holdOf(facts, nowMs),
    report: facts.report === undefined ? null : reportListing(facts.report),
    seen:
      facts.attempt.t3_state === null
        ? null
        : {
            state: facts.attempt.t3_state,
            since: facts.attempt.t3_since!,
            until: facts.attempt.t3_until,
          },
    nudgeFor:
      facts.attempt.nudged_since !== null &&
      facts.attempt.nudged_since === facts.attempt.lapsed_since
        ? facts.attempt.nudged_since
        : null,
  }));
});

/** The open attempts whose worker is owed a nudge, for T3 to send once each. */
export const nudgesOwed = Effect.fn("WorkEngine.nudgesOwed")(function* () {
  return (yield* attemptHolds()).filter(
    (attempt): attempt is AttemptHold & { readonly threadId: string; readonly nudgeFor: string } =>
      attempt.threadId !== null && attempt.nudgeFor !== null,
  );
});

/** The first lapse to come if nothing changes, for the timer. */
export const nextLapse = Effect.fn("WorkEngine.nextLapse")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
  const lapses = (yield* loadFacts(sql)).flatMap((facts) => {
    const next = lapseAt(facts.attempt, holdOf(facts, nowMs));
    return next === null ? [] : [{ id: facts.attempt.id, since: next.since, atMs: next.at }];
  });
  const [first] = lapses.toSorted((a, b) => a.atMs - b.atMs);
  return first ?? null;
});
