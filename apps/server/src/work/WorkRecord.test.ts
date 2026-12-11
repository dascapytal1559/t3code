import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import type { CommandMeta } from "@t3tools/work-engine/commands";
import { execute } from "@t3tools/work-engine/Engine";
import { listTasks } from "@t3tools/work-engine/queries";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveCliAuthConfig } from "../cli/config.ts";
import { workPaths } from "../cli/work.ts";
import * as ServerConfig from "../config.ts";
import * as WorkRecord from "./WorkRecord.ts";
import * as WorkStore from "./WorkStore.ts";

const layer = ServerConfig.layerTest(process.cwd(), { prefix: "t3-work-record-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

/** The record as the server hosts it, opened when the test asks, so a test can set the file up first. */
const host = Layer.build(WorkRecord.layer).pipe(
  Effect.map((context) => Context.get(context, WorkRecord.WorkRecord)),
);

const meta = (requestId: string): CommandMeta => ({ door: "cli", actor: "test", requestId });
const slugs = Effect.map(listTasks(), (tasks) => tasks.map((task) => task.slug));

const sqlite = (filename: string, readonly = false) =>
  Layer.build(NodeSqliteClient.layer({ filename, readonly })).pipe(
    Effect.map((context) => Context.get(context, SqlClient.SqlClient)),
  );

it.layer(layer)("WorkRecord", (it) => {
  it.effect("the server and a command writing on its own share one record", () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const record = yield* host;
      yield* record.execute(
        { type: "task.add", slug: "through-server", title: "Sent to the server", kind: "task" },
        meta("one"),
      );
      // What `t3 work` does when the server it found stops answering. Its process is stood in
      // for by a second connection off this thread: one on it would block the server's own.
      const command = yield* WorkStore.open({ stateDir, mode: "serve" });
      yield* command.run(
        execute(
          { type: "task.add", slug: "by-itself", title: "Written by the command", kind: "task" },
          meta("two"),
        ),
      );
      assert.deepEqual(yield* record.read(slugs), ["through-server", "by-itself"]);

      const reader = yield* WorkStore.open({ stateDir, mode: "read" });
      assert.deepEqual(yield* reader.run(slugs), ["through-server", "by-itself"]);

      const copy = yield* reader.backup("manual");
      const copied = yield* sqlite(copy, true);
      assert.deepEqual(yield* copied`SELECT slug FROM tasks ORDER BY id`, [
        { slug: "through-server" },
        { slug: "by-itself" },
      ]);
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      assert.isTrue(yield* fs.exists(path.join(path.dirname(copy), "README.md")));
    }),
  );

  it.effect("a record from a newer T3 Code leaves the server running and is not touched", () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const filename = path.join(stateDir, WorkStore.WORK_DB_FILE);
      const fs = yield* FileSystem.FileSystem;
      yield* fs.remove(filename, { force: true });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const sql = yield* sqlite(filename);
          yield* sql`
            CREATE TABLE work_migrations (
              id INTEGER PRIMARY KEY,
              name TEXT NOT NULL,
              applied_at TEXT NOT NULL
            ) STRICT
          `;
          yield* sql`INSERT INTO work_migrations VALUES (99, 'Future', '2030-01-01T00:00:00Z')`;
        }),
      );

      const record = yield* host;
      const read = yield* record.read(slugs).pipe(Effect.flip);
      assert.include(read.detail, "schema 99");
      const write = yield* record
        .execute({ type: "record.check" }, meta("three"))
        .pipe(Effect.flip);
      assert.include(write.message, "schema 99");

      const sql = yield* sqlite(filename, true);
      assert.deepEqual(yield* sql`SELECT name FROM sqlite_schema WHERE type = 'table'`, [
        { name: "work_migrations" },
      ]);
    }),
  );

  it.effect("`t3 work` looks for the record where the server keeps it", () =>
    Effect.gen(function* () {
      const cases = [
        { flag: Option.some("/tmp/explicit-home"), env: { VITE_DEV_SERVER_URL: "http://x:1" } },
        { flag: Option.none<string>(), env: { T3CODE_HOME: "/tmp/env-home" } },
        { flag: Option.none<string>(), env: { VITE_DEV_SERVER_URL: "http://127.0.0.1:5173" } },
        { flag: Option.none<string>(), env: {} },
      ];
      for (const { flag, env } of cases) {
        const inEnvironment = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(
            Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
            Effect.provideService(HostProcess.HomeDirectory, "/tmp/a-home"),
          );
        const server = yield* resolveCliAuthConfig({ baseDir: flag }, Option.none(), {
          prepareDirectories: false,
          quietLogs: true,
        }).pipe(Effect.provide(NetService.layer), inEnvironment);
        assert.deepEqual(yield* inEnvironment(workPaths(flag)), {
          stateDir: server.stateDir,
          serverRuntimeStatePath: server.serverRuntimeStatePath,
        });
      }
    }),
  );
});
