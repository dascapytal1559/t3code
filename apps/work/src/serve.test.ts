import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { assert, describe, it } from "@effect/vitest";
import { WORK_PROTOCOL, WORK_SOCKET_FILE, WorkProgramRpcs } from "@t3tools/work-client/protocol";
import * as WorkClient from "@t3tools/work-client/WorkClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";

import { serve } from "./serve.ts";

/** An empty T3 state folder, short enough for a socket's path. */
const makeStateDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stateDir = yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "t3-work-" });
  return { stateDir, socketPath: path.join(stateDir, WORK_SOCKET_FILE) };
});

const add = (slug: string) => ({
  command: { type: "task.add", slug, title: `Made up ${slug}`, kind: "task" },
  door: "cli" as const,
  actor: "test",
  requestId: `add-${slug}`,
});

describe("the work record's program", () => {
  it.live("answers every caller from one record, and tells them when it changes", () =>
    Effect.gen(function* () {
      const { stateDir, socketPath } = yield* makeStateDir;
      // A crash leaves its socket behind; the next start takes the place over.
      yield* (yield* FileSystem.FileSystem).writeFileString(socketPath, "");
      yield* serve({ stateDir, build: "test" });

      const page = yield* WorkClient.connect(socketPath);
      const command = yield* WorkClient.connect(socketPath);
      const heard = yield* Queue.unbounded<number>();
      yield* page.client.changes().pipe(
        Stream.runForEach((version) => Queue.offer(heard, version)),
        Effect.forkScoped,
      );
      yield* Queue.take(heard);

      const first = yield* command.client.execute(add("one"));
      yield* Queue.take(heard);
      assert.deepEqual(
        (yield* page.client.view()).items.map((item) => item.slug),
        ["one"],
      );
      assert.deepEqual(yield* command.client.execute(add("one")), { ...first, replayed: true });
      const refused = yield* command.client
        .execute({ ...add("one"), requestId: "again" })
        .pipe(Effect.flip);
      assert.equal(refused._tag, "WorkRefused");

      const second = yield* serve({ stateDir, build: "test" }).pipe(Effect.flip);
      assert.equal(second._tag, "WorkProgramAlreadyRunning");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("a caller that speaks another version is told which side is older", () =>
    Effect.gen(function* () {
      const { socketPath } = yield* makeStateDir;
      const newer = {
        protocol: WORK_PROTOCOL + 1,
        build: "",
        pid: 0,
        startedAt: "",
        problem: null,
      };
      yield* Layer.build(
        RpcServer.layer(WorkProgramRpcs).pipe(
          Layer.provide([
            WorkProgramRpcs.toLayer({
              greet: () => Effect.succeed(newer),
              execute: () => Effect.die("never asked"),
              view: () => Effect.die("never asked"),
              changes: () => Stream.die("never asked"),
            }),
            RpcServer.layerProtocolSocketServer,
          ]),
          Layer.provide([
            NodeSocketServer.layer({ path: socketPath }),
            RpcSerialization.layerNdjson,
          ]),
        ),
      );
      const error = yield* WorkClient.connect(socketPath).pipe(Effect.flip);
      assert.include(error.message, "is newer than this T3 Code");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("a connection is over the moment its program is, and the next one fails at once", () =>
    Effect.gen(function* () {
      const { stateDir, socketPath } = yield* makeStateDir;
      const program = yield* Scope.make();
      yield* serve({ stateDir, build: "test" }).pipe(Scope.provide(program));
      const connection = yield* WorkClient.connect(socketPath);
      yield* Scope.close(program, Exit.void);
      yield* connection.closed;
      const next = yield* WorkClient.connect(socketPath).pipe(Effect.flip);
      assert.equal(next._tag, "WorkProgramAway");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
