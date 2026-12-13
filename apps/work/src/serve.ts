import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { WORK_PROTOCOL, WORK_SOCKET_FILE, WorkProgramRpcs } from "@t3tools/work-client/protocol";
import * as WorkClient from "@t3tools/work-client/WorkClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";

import * as WorkHost from "./WorkHost.ts";

export class WorkProgramAlreadyRunning extends Schema.TaggedError<WorkProgramAlreadyRunning>()(
  "WorkProgramAlreadyRunning",
  { socketPath: Schema.String },
) {
  override get message(): string {
    return `Another work record program already answers at ${this.socketPath}.`;
  }
}

/** What the Mac's socket address holds, one byte short of 104 for its end mark. */
const SOCKET_PATH_BYTES = 103;

export class WorkSocketPathTooLong extends Schema.TaggedError<WorkSocketPathTooLong>()(
  "WorkSocketPathTooLong",
  { socketPath: Schema.String },
) {
  override get message(): string {
    return `${this.socketPath} is too long for a socket (at most ${SOCKET_PATH_BYTES} bytes). Use a T3 home with a shorter path.`;
  }
}

/** Whether anything answers. A crash leaves the socket file behind, so the file proves nothing. */
const answers = Effect.fn("work.answers")(function* (socketPath: string) {
  return yield* WorkClient.connect(socketPath).pipe(
    Effect.scoped,
    Effect.as(true),
    Effect.catchTags({
      WorkProgramAway: ({ silent }) => Effect.succeed(silent),
      WorkProtocolMismatch: () => Effect.succeed(true),
    }),
  );
});

/** Opens the record in `stateDir` and answers for it until the scope closes. */
export const serve = Effect.fn("work.serve")(function* (options: {
  readonly stateDir: string;
  readonly build: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const socketPath = path.join(options.stateDir, WORK_SOCKET_FILE);
  if (new TextEncoder().encode(socketPath).length > SOCKET_PATH_BYTES) {
    return yield* new WorkSocketPathTooLong({ socketPath });
  }
  if (yield* answers(socketPath)) return yield* new WorkProgramAlreadyRunning({ socketPath });
  yield* fs.remove(socketPath, { force: true });
  // The socket listens while the record opens beside it, so the folder must exist before either.
  yield* fs.makeDirectory(options.stateDir, { recursive: true });

  const startedAt = DateTime.formatIso(yield* DateTime.now);
  const handlers = WorkProgramRpcs.toLayer(
    Effect.gen(function* () {
      const host = yield* WorkHost.WorkHost;
      const greeting = {
        protocol: WORK_PROTOCOL,
        build: options.build,
        pid: process.pid,
        startedAt,
        problem: host.problem,
      };
      return {
        greet: () => Effect.succeed(greeting),
        execute: ({ command, ...meta }) => host.execute(command, meta),
        view: () => host.view,
        task: ({ slug }) => host.task(slug),
        restartRoster: () => host.restartRoster,
        seatAgent: () => host.seatAgent,
        dueRequests: () => host.dueRequests,
        listAttempts: () => host.listAttempts,
        nudgesOwed: () => host.nudgesOwed,
        changes: () => host.changes,
      };
    }),
  );
  yield* Layer.build(
    RpcServer.layer(WorkProgramRpcs).pipe(
      Layer.provide([
        handlers,
        // A caller that stops ends its connection without a goodbye, which Effect calls an error.
        RpcServer.layerProtocolSocketServer.pipe(
          Layer.provide(Layer.succeed(References.UnhandledLogLevel, "Debug")),
        ),
      ]),
      Layer.provide([
        WorkHost.layer({ stateDir: options.stateDir }),
        NodeSocketServer.layer({ path: socketPath }),
        RpcSerialization.layerNdjson,
      ]),
    ),
  );
  yield* fs.chmod(socketPath, 0o600);
  yield* Effect.logInfo("The work record's program is up", { build: options.build, socketPath });
});
