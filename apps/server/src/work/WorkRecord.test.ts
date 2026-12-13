import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import type { WorkPageData } from "@t3tools/contracts";
import { serve } from "@t3tools/work/serve";
import { WORK_COMMAND_FILE, WORK_DB_FILE } from "@t3tools/work-client/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as WorkRecord from "./WorkRecord.ts";

const layer = ServerConfig.layerTest(process.cwd(), { prefix: "t3-work-record-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

const add = (slug: string) =>
  [
    { type: "task.add", slug, title: `Made up ${slug}`, kind: "task" },
    { door: "cli", actor: "test", requestId: `add-${slug}` },
  ] as const;

const shown = ({ view, problem }: WorkPageData) => ({
  items: view?.items.map((item) => item.slug) ?? null,
  away: problem?.away ?? false,
});

describe("WorkRecord", () => {
  it.live("calls and an open page find the program again after it was away", () =>
    Effect.gen(function* () {
      const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const command = path.join(baseDir, WORK_COMMAND_FILE);
      yield* fs.makeDirectory(stateDir, { recursive: true });
      const start = Effect.gen(function* () {
        const program = yield* Scope.make();
        yield* serve({ stateDir, build: "test" }).pipe(Scope.provide(program));
        return program;
      });
      const record = Context.get(yield* Layer.build(WorkRecord.layer), WorkRecord.WorkRecord);

      // Nothing installed: a call fails at once and a T3 start waits for no program.
      const refused = yield* record
        .execute(...add("zero"))
        .pipe(Effect.flip, Effect.timeout("1 second"));
      assert.include(refused.detail, "is not running");
      assert.equal(yield* record.presence, "absent");
      yield* fs.makeDirectory(path.dirname(command), { recursive: true });
      yield* fs.writeFileString(command, "");
      yield* fs.writeFileString(path.join(stateDir, WORK_DB_FILE), "");

      // An installed program T3 is up before: the call waits for it.
      const early = yield* Effect.forkScoped(record.execute(...add("one")));
      const first = yield* start;
      const answer = yield* Fiber.join(early);
      assert.equal(yield* record.presence, "here");

      const pages = yield* Queue.unbounded<WorkPageData>();
      yield* record.pageChanges.pipe(
        Stream.runForEach((page) => Queue.offer(pages, page)),
        Effect.forkScoped,
      );
      assert.deepEqual(shown(yield* Queue.take(pages)), { items: ["one"], away: false });

      yield* Scope.close(first, Exit.void);
      assert.deepEqual(shown(yield* Queue.take(pages)), { items: ["one"], away: true });
      assert.include((yield* Effect.flip(record.view)).detail, "is not running");
      assert.equal(yield* record.presence, "late");
      const back = yield* Effect.forkScoped(record.awaitProgram("1 minute"));

      yield* start;
      assert.isTrue(yield* Fiber.join(back));
      assert.deepEqual(shown(yield* Queue.take(pages)), { items: ["one"], away: false });
      // The request T3 repeats when the program went before it could answer.
      assert.deepEqual(yield* record.execute(...add("one")), { ...answer, replayed: true });
      yield* record.execute(...add("two"));
      assert.deepEqual(shown(yield* Queue.take(pages)), { items: ["one", "two"], away: false });
    }).pipe(Effect.provide(layer)),
  );
});
