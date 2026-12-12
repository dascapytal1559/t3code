import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";

import { WORK_PROTOCOL, WorkProgramRpcs } from "./protocol.ts";

/** Nothing answers at the socket: the program is stopped, restarting or not installed. */
export class WorkProgramAway extends Schema.TaggedError<WorkProgramAway>()("WorkProgramAway", {
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return "The work record's program is not running. `t3-work status` says why.";
  }
}

export class WorkProtocolMismatch extends Schema.TaggedError<WorkProtocolMismatch>()(
  "WorkProtocolMismatch",
  { program: Schema.Number, caller: Schema.Number },
) {
  override get message(): string {
    return this.program < this.caller
      ? `The work record's program is older than this T3 Code (version ${this.program}, needs ${this.caller}). Install its newer build with \`t3-work install\`.`
      : `The work record's program is newer than this T3 Code (version ${this.program}, knows ${this.caller}). Update T3 Code.`;
  }
}

/**
 * Opens one connection and greets. It fails at once when nothing listens, and is over when
 * `closed` completes: a caller that wants to stay connected opens another.
 */
export const connect = Effect.fn("WorkClient.connect")(function* (socketPath: string) {
  const closed = yield* Deferred.make<void>();
  const protocol = yield* Layer.build(
    // A slow command holds the program's only thread, so silence is not yet absence.
    RpcClient.layerProtocolSocket({ pingInterval: "1 minute" }).pipe(
      Layer.provide([
        NodeSocket.layerNet({ path: socketPath }),
        RpcSerialization.layerNdjson,
        Layer.succeed(RpcClient.ConnectionHooks, {
          onConnect: Effect.void,
          onDisconnect: Deferred.succeed(closed, undefined),
        }),
      ]),
    ),
  );
  const client = yield* RpcClient.make(WorkProgramRpcs).pipe(Effect.provide(protocol));
  const greeting = yield* client
    .greet()
    .pipe(Effect.mapError((cause) => new WorkProgramAway({ cause })));
  if (greeting.protocol !== WORK_PROTOCOL) {
    return yield* new WorkProtocolMismatch({ program: greeting.protocol, caller: WORK_PROTOCOL });
  }
  return { client, greeting, closed: Deferred.await(closed) };
});
