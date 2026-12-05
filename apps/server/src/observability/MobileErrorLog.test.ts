import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { MobileErrorReport } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { describe } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as MobileErrorLog from "./MobileErrorLog.ts";

const layer = MobileErrorLog.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-mobile-errors-" })),
  Layer.provideMerge(NodeServices.layer),
);

const report = (id: string, overrides: Partial<MobileErrorReport> = {}): MobileErrorReport => ({
  id,
  kind: "error",
  fatal: true,
  name: "TypeError",
  stack: "    at close (main.jsbundle:1:1234)\n    at onPress (main.jsbundle:1:1300)",
  occurredAt: "2026-12-04T09:30:00.000Z",
  appVersion: "1.0.0",
  build: "142",
  platform: "ios",
  osVersion: "26.1",
  screen: "thread",
  ...overrides,
});

const decodeLine = Schema.decodeUnknownSync(
  Schema.fromJsonString(MobileErrorLog.MobileErrorLogLine),
);

const readLines = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const text = yield* fileSystem.readFileString(config.mobileErrorLogPath);
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => decodeLine(line));
});

describe("MobileErrorLog", () => {
  it.effect("appends one line per report and never rewrites earlier ones", () =>
    Effect.gen(function* () {
      const log = yield* MobileErrorLog.MobileErrorLog;
      yield* log.append({ reports: [report("a"), report("b", { fatal: false, stack: null })] });
      yield* log.append({ reports: [] });
      yield* log.append({ reports: [report("c", { kind: "unhandled-rejection" })] });

      const lines = yield* readLines;
      assert.deepStrictEqual(
        lines.map((line) => [line.id, line.kind, line.fatal, line.stack === null]),
        [
          ["a", "error", true, false],
          ["b", "error", false, true],
          ["c", "unhandled-rejection", true, false],
        ],
      );
      assert.strictEqual(lines[0]!.occurredAt, "2026-12-04T09:30:00.000Z");
      assert.isFalse(Number.isNaN(Date.parse(lines[0]!.receivedAt)));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("drops reports once the file is full instead of growing without bound", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const log = yield* MobileErrorLog.MobileErrorLog;
      yield* fileSystem.makeDirectory(config.logsDir, { recursive: true });
      const filler = `${"x".repeat(1023)}\n`.repeat(
        MobileErrorLog.MOBILE_ERROR_LOG_MAX_BYTES / 1024,
      );
      yield* fileSystem.writeFileString(config.mobileErrorLogPath, filler);

      yield* log.append({ reports: [report("late")] });

      const text = yield* fileSystem.readFileString(config.mobileErrorLogPath);
      assert.strictEqual(text.length, filler.length);
    }).pipe(Effect.provide(layer)),
  );
});
