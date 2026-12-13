import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { T3_HOME } from "../e2e.config.ts";
import { runPromise } from "./t3.ts";

const SettingsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeSettings = Schema.decodeEffect(SettingsJson);
const encodeSettings = Schema.encodeEffect(SettingsJson);

/**
 * Starts new threads in Supervised mode while `body` runs. The approval recording then waits for an
 * answer, which holds its turn open.
 */
export const withSupervisedThreads = async (body: () => Promise<void>) => {
  const settings = await runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const settingsPath = (yield* Path.Path).join(T3_HOME, "userdata/settings.json");
      const original = yield* fs.readFileString(settingsPath);
      const supervised = yield* encodeSettings({
        ...(yield* decodeSettings(original)),
        defaultRuntimeMode: "approval-required",
      });
      return {
        supervise: fs.writeFileString(settingsPath, supervised),
        restore: fs.writeFileString(settingsPath, original),
      };
    }),
  );
  try {
    await runPromise(settings.supervise);
    await body();
  } finally {
    await runPromise(settings.restore);
  }
};
