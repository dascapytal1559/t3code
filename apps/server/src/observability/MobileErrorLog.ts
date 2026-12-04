import { IsoDateTime, MobileErrorReport, MobileErrorReportError } from "@t3tools/contracts";
import type { MobileErrorReportInput } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";

/** A phone stuck in a crash loop stops filling the disk here; nothing else trims this file. */
export const MOBILE_ERROR_LOG_MAX_BYTES = 20 * 1024 * 1024;

export const MobileErrorLogLine = Schema.Struct({
  receivedAt: IsoDateTime,
  ...MobileErrorReport.fields,
});
const encodeLine = Schema.encodeSync(Schema.fromJsonString(MobileErrorLogLine));

export class MobileErrorLog extends Context.Service<
  MobileErrorLog,
  {
    readonly append: (input: MobileErrorReportInput) => Effect.Effect<void, MobileErrorReportError>;
  }
>()("t3/observability/MobileErrorLog") {}

/** Fork: the phone app's JavaScript errors, one JSON line each, in the server's own logs folder. */
const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = config.mobileErrorLogPath;

  const append = Effect.fn("MobileErrorLog.append")(
    function* ({ reports }: MobileErrorReportInput) {
      if (reports.length === 0) return;
      const size = yield* fileSystem.stat(file).pipe(
        Effect.map((info) => Number(info.size)),
        Effect.catchTags({ PlatformError: () => Effect.succeed(0) }),
      );
      if (size >= MOBILE_ERROR_LOG_MAX_BYTES) {
        yield* Effect.logWarning("The phone error log is full; dropping reports.", {
          file,
          dropped: reports.length,
        });
        return;
      }
      const receivedAt = DateTime.formatIso(yield* DateTime.now);
      const text = reports.map((report) => `${encodeLine({ receivedAt, ...report })}\n`).join("");
      yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
      // One O_APPEND write per call, so calls from other connections never split a line.
      yield* fileSystem.writeFileString(file, text, { flag: "a" });
    },
    Effect.mapError((cause) => new MobileErrorReportError({ cause })),
  );

  return MobileErrorLog.of({ append });
});

export const layer = Layer.effect(MobileErrorLog, make);
