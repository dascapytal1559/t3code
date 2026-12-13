import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";

import { WORK_PROTOCOL, WorkProgramRpcs } from "./protocol.ts";

const isRpcClientError = Schema.is(RpcClientError.RpcClientError);

/** The program is stopped, restarting or not installed, or it went in the middle of a call. */
export class WorkProgramAway extends Schema.TaggedError<WorkProgramAway>()("WorkProgramAway", {
  /** It took the connection and then said nothing: it runs, but too busy or stuck to answer. */
  silent: Schema.Boolean,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.silent
      ? "The work record's program is running but does not answer. `t3-work status` says more."
      : "The work record's program is not running. `t3-work status` says why.";
  }
}

export class WorkProtocolMismatch extends Schema.TaggedError<WorkProtocolMismatch>()(
  "WorkProtocolMismatch",
  { program: Schema.Number, caller: Schema.Number },
) {
  override get message(): string {
    return this.program < this.caller
      ? `The work record's program is older than what asked it (version ${this.program}, needs ${this.caller}). Install its newer build with \`t3-work install\`.`
      : `The work record's program is newer than what asked it (version ${this.program}, knows ${this.caller}). Update T3 Code.`;
  }
}

const away = (cause: unknown) => new WorkProgramAway({ silent: false, cause });

/**
 * A program that crashes drops the connection; one that stops cleanly ends each open call by
 * interrupting it, which would otherwise look like the caller's own interruption.
 */
const goneIsAway = <A, E, R>(effect: Effect.Effect<A, E | RpcClientError.RpcClientError, R>) =>
  effect.pipe(
    Effect.catchIf(isRpcClientError, (cause) => Effect.fail(away(cause))),
    Effect.catchCauseIf(Cause.hasInterruptsOnly, (cause) => Effect.fail(away(cause))),
  );

/** Opens one connection and greets, or fails at once when nothing listens. */
export const connect = Effect.fn("WorkClient.connect")(function* (socketPath: string) {
  const protocol = yield* Layer.build(
    // A slow command holds the program's only thread, so silence is not yet absence.
    RpcClient.layerProtocolSocket({ pingInterval: "1 minute" }).pipe(
      Layer.provide([NodeSocket.layerNet({ path: socketPath }), RpcSerialization.layerNdjson]),
    ),
  ).pipe(Effect.mapError(away));
  const client = yield* RpcClient.make(WorkProgramRpcs).pipe(Effect.provide(protocol));
  const greeting = yield* client.greet().pipe(
    goneIsAway,
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.fail(new WorkProgramAway({ silent: true })),
    }),
  );
  if (greeting.protocol !== WORK_PROTOCOL) {
    return yield* new WorkProtocolMismatch({ program: greeting.protocol, caller: WORK_PROTOCOL });
  }
  return { client, greeting };
});

type Client = Effect.Success<ReturnType<typeof connect>>["client"];

/**
 * One call, or one subscription, on a connection of its own. `WorkProgramAway` can also mean the
 * program went after it had done the work: repeat a command under the same request id, and it
 * lands once.
 */
export const call = <A, E>(
  socketPath: string,
  use: (client: Client) => Effect.Effect<A, E | RpcClientError.RpcClientError>,
) =>
  connect(socketPath).pipe(
    Effect.flatMap(({ client }) => use(client)),
    goneIsAway,
    Effect.scoped,
  );
