import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  WORK_DB_FILE,
  WORK_PROTOCOL,
  WORK_SOCKET_FILE,
  WorkProgramRpcs,
} from "@t3tools/work-client/protocol";
import * as WorkClient from "@t3tools/work-client/WorkClient";
import { execute } from "@t3tools/work-engine/Engine";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";

import { serve } from "./serve.ts";
import * as WorkHost from "./WorkHost.ts";
import * as WorkStore from "./WorkStore.ts";

const sqlite = (filename: string) =>
  Layer.build(NodeSqliteClient.layer({ filename })).pipe(
    Effect.map((context) => Context.get(context, SqlClient.SqlClient)),
  );

/** An empty T3 state folder, short enough for a socket's path. */
const makeStateDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stateDir = yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "t3-work-" });
  return { stateDir, socketPath: path.join(stateDir, WORK_SOCKET_FILE) };
});

/** Reads the record beside the program, as another of its callers would. */
const inRecord =
  (stateDir: string) =>
  <A>(query: Effect.Effect<A, SqlError.SqlError, SqlClient.SqlClient>) =>
    WorkStore.open({ stateDir, mode: "read" }).pipe(
      Effect.flatMap((store) => store.run(query)),
      Effect.orDie,
      Effect.scoped,
    );

const eventIds = (command: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly request_id: string }>`
      SELECT request_id FROM events WHERE command = ${command}
    `,
  ).pipe(Effect.map((rows) => rows.map((row) => row.request_id)));

const add = (slug: string) => ({
  command: { type: "task.add", slug, title: `Made up ${slug}`, kind: "task" },
  door: "cli" as const,
  actor: "test",
  requestId: `add-${slug}`,
});

/** Opens an attempt at a task by a thread already working on it. */
const adopt = (host: WorkHost.WorkHost["Service"], slug: string) => {
  const { command, ...meta } = add(slug);
  return Effect.andThen(
    host.execute(command, meta),
    host.execute(
      { type: "attempt.adopt", slug, threadId: `thread-${slug}` },
      { ...meta, requestId: `adopt-${slug}` },
    ),
  );
};

const observe = (
  host: WorkHost.WorkHost["Service"],
  id: string,
  state: "idle" | "running",
  since: string,
) =>
  host.execute(
    { type: "attempt.observe", id, state, since },
    { door: "engine", actor: "test", requestId: `observe-${id}-${state}` },
  );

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

  it.live("a command that writes the file itself shares the record with the program", () =>
    Effect.gen(function* () {
      const { stateDir, socketPath } = yield* makeStateDir;
      yield* serve({ stateDir, build: "test" });
      const { client } = yield* WorkClient.connect(socketPath);
      yield* client.execute(add("through-program"));

      const command = yield* WorkStore.open({ stateDir, mode: "write" });
      yield* command.run(execute(add("by-itself").command, add("by-itself")));
      // The same request both ways, as when the program went before it could answer.
      const twice = yield* command.run(
        execute(add("through-program").command, add("through-program")),
      );
      assert.isTrue(twice.replayed);
      assert.deepEqual(
        (yield* client.view()).items.map((item) => item.slug),
        ["through-program", "by-itself"],
      );

      const reader = yield* WorkStore.open({ stateDir, mode: "read" });
      const copied = yield* sqlite(yield* reader.backup("manual"));
      assert.deepEqual(yield* copied`SELECT slug FROM tasks ORDER BY id`, [
        { slug: "through-program" },
        { slug: "by-itself" },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("a record from a newer build leaves the program up to say so, and is not touched", () =>
    Effect.gen(function* () {
      const { stateDir, socketPath } = yield* makeStateDir;
      const path = yield* Path.Path;
      const sql = yield* sqlite(path.join(stateDir, WORK_DB_FILE));
      yield* sql`
        CREATE TABLE work_migrations (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        ) STRICT
      `;
      yield* sql`INSERT INTO work_migrations VALUES (99, 'Future', '2030-01-01T00:00:00Z')`;

      yield* serve({ stateDir, build: "test" });
      const { client, greeting } = yield* WorkClient.connect(socketPath);
      assert.include(greeting.problem, "schema 99");
      assert.include((yield* Effect.flip(client.view())).message, "schema 99");
      assert.include((yield* Effect.flip(client.execute(add("one")))).message, "schema 99");
      assert.deepEqual(yield* sql`SELECT name FROM sqlite_schema WHERE type = 'table'`, [
        { name: "work_migrations" },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("records each due time once as it passes, and every change sets its timer again", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-21T09:00:00Z"));
      const { stateDir } = yield* makeStateDir;
      const host = Context.get(yield* Layer.build(WorkHost.layer({ stateDir })), WorkHost.WorkHost);
      const followUp = (key: string, due: string) =>
        host.execute(
          { type: "request.open", kind: "follow-up", key, detail: `Check ${key}`, due },
          { door: "cli", actor: "test", requestId: `open-${key}` },
        );
      const dueKeys = host.dueRequests.pipe(
        Effect.map((requests) => requests.map((request) => request.key)),
      );
      /** Waits, change by change, until the requests that fell due are these. */
      const fallen = (keys: ReadonlyArray<string>) =>
        host.changes.pipe(
          Stream.mapEffect(() => dueKeys),
          Stream.filter((due) => due.join() === keys.join()),
          Stream.runHead,
          Effect.forkScoped,
        );

      yield* followUp("deploy", "2026-12-21T10:00:00.000Z");
      yield* TestClock.adjust("59 minutes");
      assert.deepEqual(yield* dueKeys, []);
      // Opened after the timer last slept, and due before what it slept for.
      yield* followUp("hotfix", "2026-12-21T09:59:30.000Z");
      const hotfix = yield* fallen(["hotfix"]);
      yield* TestClock.adjust("31 seconds");
      yield* Fiber.join(hotfix);
      const deploy = yield* fallen(["deploy", "hotfix"]);
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(deploy);
      yield* TestClock.adjust("1 hour");
      assert.deepEqual(yield* inRecord(stateDir)(eventIds("request.fall-due")), [
        "due:2:2026-12-21T09:59:30.000Z",
        "due:1:2026-12-21T10:00:00.000Z",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("lapses a worker nobody holds once for the stretch, and none T3 never described", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-21T09:00:00Z"));
      const { stateDir } = yield* makeStateDir;
      const host = Context.get(yield* Layer.build(WorkHost.layer({ stateDir })), WorkHost.WorkHost);
      yield* adopt(host, "fix-login");
      yield* adopt(host, "never-described");
      const nudged = yield* host.changes.pipe(
        Stream.mapEffect(() => host.nudgesOwed),
        Stream.filter((owed) => owed.length > 0),
        Stream.runHead,
        Effect.forkScoped,
      );
      yield* observe(host, "fix-login#1", "idle", "2026-12-21T09:00:00.000Z");
      yield* TestClock.adjust("10 minutes");
      yield* Fiber.join(nudged);
      yield* TestClock.adjust("1 day");
      assert.deepEqual(yield* inRecord(stateDir)(eventIds("attempt.lapse")), [
        "lapse:fix-login#1:2026-12-21T09:00:00Z",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("a program that was away lets T3 say what a worker did before it finds a lapse", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-21T09:00:00Z"));
      const { stateDir } = yield* makeStateDir;
      const run = <A, E>(use: (host: WorkHost.WorkHost["Service"]) => Effect.Effect<A, E>) =>
        Layer.build(WorkHost.layer({ stateDir })).pipe(
          Effect.flatMap((context) => use(Context.get(context, WorkHost.WorkHost))),
          Effect.scoped,
        );
      yield* run((host) =>
        Effect.andThen(
          adopt(host, "fix-login"),
          observe(host, "fix-login#1", "idle", "2026-12-21T09:00:00.000Z"),
        ),
      );
      yield* TestClock.adjust("20 minutes");
      yield* run((host) =>
        Effect.gen(function* () {
          // The timer takes its turns at the record between these reads.
          yield* Effect.repeat(host.nudgesOwed, { times: 20 });
          yield* TestClock.adjust("30 seconds");
          yield* observe(host, "fix-login#1", "running", "2026-12-21T09:05:00.000Z");
          yield* TestClock.adjust("1 hour");
        }),
      );
      assert.deepEqual(yield* inRecord(stateDir)(eventIds("attempt.lapse")), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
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
              task: () => Effect.die("never asked"),
              restartRoster: () => Effect.die("never asked"),
              seatAgent: () => Effect.die("never asked"),
              dueRequests: () => Effect.die("never asked"),
              listAttempts: () => Effect.die("never asked"),
              nudgesOwed: () => Effect.die("never asked"),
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
      assert.include(error.message, "is newer than what asked it");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("a call is over the moment its program is, and the next one fails at once", () =>
    Effect.gen(function* () {
      const { stateDir, socketPath } = yield* makeStateDir;
      const program = yield* Scope.make();
      yield* serve({ stateDir, build: "test" }).pipe(Scope.provide(program));
      const heard = yield* Deferred.make<void>();
      const open = yield* WorkClient.call(socketPath, (client) =>
        client.changes().pipe(Stream.runForEach(() => Deferred.succeed(heard, undefined))),
      ).pipe(Effect.flip, Effect.forkScoped);
      yield* Deferred.await(heard);
      yield* Scope.close(program, Exit.void);
      assert.equal((yield* Fiber.join(open))._tag, "WorkProgramAway");
      const next = yield* WorkClient.connect(socketPath).pipe(Effect.flip);
      assert.equal(next._tag, "WorkProgramAway");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
