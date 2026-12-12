import { WorkReadError, WorkView } from "@t3tools/contracts/work";
import { WorkRefused } from "@t3tools/work-engine/commands";
import { WORK_DOORS } from "@t3tools/work-engine/model";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

/**
 * Raise this when T3 Code starts to need a command, a read or a field the program did not have
 * before. The two sides compare it once per connection and neither works around a difference.
 */
export const WORK_PROTOCOL = 1;

/** The program listens here, beside the record: a file only the user's own account can open. */
export const WORK_SOCKET_FILE = "work.sock";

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
  /** Emits on connecting and after each change; the caller then reads what it shows. */
  Rpc.make("changes", { success: Schema.Number, stream: true }),
);
