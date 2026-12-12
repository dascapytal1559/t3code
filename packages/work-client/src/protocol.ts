import { WorkReadError, WorkTaskDetail, WorkView } from "@t3tools/contracts/work";
import { WorkRefused } from "@t3tools/work-engine/commands";
import { REQUEST_KINDS, SEAT_WAKES, WORK_DOORS } from "@t3tools/work-engine/model";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

/**
 * Raise this when T3 Code starts to need a command, a read or a field the program did not have
 * before. The two sides compare it once per connection and neither works around a difference.
 */
export const WORK_PROTOCOL = 2;

/** The record, beside T3's database and never inside it. Only the program and its commands open it. */
export const WORK_DB_FILE = "work.sqlite";

/** The program listens here, beside the record: a file only the user's own account can open. */
export const WORK_SOCKET_FILE = "work.sock";

/** Where a T3 home has the command for as long as the program is installed. */
export const WORK_COMMAND_FILE = "bin/t3-work";

/** Both sides must read this across a version difference, so its fields never change. */
export const WorkGreeting = Schema.Struct({
  protocol: Schema.Number,
  /** The commit the program was built from. */
  build: Schema.String,
  pid: Schema.Number,
  startedAt: Schema.String,
  /** Why the record cannot be opened, while the program itself is up. */
  problem: Schema.NullOr(Schema.String),
});
export type WorkGreeting = typeof WorkGreeting.Type;

/** The coordinator, as T3 finds its thread. */
export const WorkSeat = Schema.Struct({
  threadId: Schema.String,
  /** Which of its conversations this is, counted from one. */
  generation: Schema.Number,
  /** The T3 run that started that conversation, once T3 has named one. */
  sessionRun: Schema.NullOr(Schema.String),
  wakes: Schema.Literals(SEAT_WAKES),
});
export type WorkSeat = typeof WorkSeat.Type;

/** An open attempt: one worker's try at a task. */
export const WorkAttempt = Schema.Struct({
  id: Schema.String,
  /** Null until its launch returns a thread. */
  threadId: Schema.NullOr(Schema.String),
  openedAt: Schema.String,
  boundAt: Schema.NullOr(Schema.String),
});
export type WorkAttempt = typeof WorkAttempt.Type;

/** What T3 checks at each of its starts: the seat, and every attempt still open. */
export const WorkRestartRoster = Schema.Struct({
  seat: Schema.NullOr(WorkSeat),
  attempts: Schema.Array(WorkAttempt),
});
export type WorkRestartRoster = typeof WorkRestartRoster.Type;

/** An open request whose time has come, which T3 wakes the seat for. */
export const WorkDueRequest = Schema.Struct({
  id: Schema.Number,
  kind: Schema.Literals(REQUEST_KINDS),
  key: Schema.String,
  detail: Schema.String,
  dueAt: Schema.NullOr(Schema.String),
});
export type WorkDueRequest = typeof WorkDueRequest.Type;

/** A worker nobody holds, which T3 nudges once for that stretch. */
export const WorkNudge = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  /** When the stretch of nobody began. */
  nudgeFor: Schema.String,
});
export type WorkNudge = typeof WorkNudge.Type;

/** Everything the work record's program answers. It decides and records; callers send facts. */
export const WorkProgramRpcs = RpcGroup.make(
  Rpc.make("greet", { success: WorkGreeting }),
  Rpc.make("execute", {
    payload: {
      /** Checked by the engine, which says in words what it cannot read. */
      command: Schema.Unknown,
      door: Schema.Literals(WORK_DOORS),
      actor: Schema.String,
      requestId: Schema.String,
    },
    success: Schema.Record(Schema.String, Schema.Unknown),
    error: Schema.Union([WorkRefused, WorkReadError]),
  }),
  Rpc.make("view", { success: WorkView, error: WorkReadError }),
  Rpc.make("task", {
    payload: { slug: Schema.String },
    /** Null when no task has that name. */
    success: Schema.NullOr(WorkTaskDetail),
    error: WorkReadError,
  }),
  Rpc.make("restartRoster", { success: WorkRestartRoster, error: WorkReadError }),
  /** Null while no coordinator is registered. */
  Rpc.make("seatAgent", { success: Schema.NullOr(WorkSeat), error: WorkReadError }),
  Rpc.make("dueRequests", { success: Schema.Array(WorkDueRequest), error: WorkReadError }),
  Rpc.make("listAttempts", { success: Schema.Array(WorkAttempt), error: WorkReadError }),
  Rpc.make("nudgesOwed", { success: Schema.Array(WorkNudge), error: WorkReadError }),
  /** Emits on connecting and after each change; the caller then reads what it shows. */
  Rpc.make("changes", { success: Schema.Number, stream: true }),
);
