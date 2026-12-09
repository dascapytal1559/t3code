import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as AppleSpeech from "./AppleSpeech.ts";

/** The dictation apps whose recording pauses read aloud, by bundle id. */
const DICTATION_APPS: Readonly<Record<string, string>> = {
  "ru.starmel.OpenSuperWhisper": "OpenSuperWhisper",
};

const decodeRecordingApps = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

/**
 * The dictation app named in one line of the helper's output (the bundle ids recording now), or
 * null when none is; undefined for a line that is not such a list.
 */
export function dictatingApp(line: string): string | null | undefined {
  const recording = Option.getOrUndefined(decodeRecordingApps(line));
  if (recording === undefined) return undefined;
  for (const bundleId of recording) {
    const app = DICTATION_APPS[bundleId];
    if (app !== undefined) return app;
  }
  return null;
}

export type DictationReport = (app: string | null) => Effect.Effect<void>;

/**
 * Which dictation app on the Mac is recording, such as OpenSuperWhisper. Read aloud holds its
 * voice meanwhile, so it neither talks over the user nor is picked up by the microphone.
 */
export class DictationActivity extends Context.Service<
  DictationActivity,
  {
    /**
     * Reports every change to `report` from now on, or stops with null. Returns what is known
     * now: null until the helper first answers, and always where it cannot run.
     */
    readonly watch: (report: DictationReport | null) => Effect.Effect<string | null>;
  }
>()("@t3tools/desktop/speech/DictationActivity") {}

export const layer = Layer.effect(
  DictationActivity,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const hostEnvironment = yield* HostProcess.Environment;
    const helper = yield* AppleSpeech.helperPath;
    const scope = yield* Effect.scope;
    const watchLock = yield* Semaphore.make(1);

    let report: DictationReport | null = null;
    let dictating: string | null = null;
    let fiber: Fiber.Fiber<unknown> | undefined;

    // The helper stays alive while its stdin is open; leaving the scope closes it.
    const run = (path: string) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(path, ["recording-apps"], { env: hostEnvironment, stderr: "ignore" }),
          );
          yield* handle.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((line) => {
              const app = dictatingApp(line);
              if (app === undefined || app === dictating) return Effect.void;
              dictating = app;
              return report?.(app) ?? Effect.void;
            }),
          );
        }),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Dictation activity helper stopped", { cause }),
        ),
        Effect.ensuring(
          Effect.suspend(() => {
            if (dictating === null) return Effect.void;
            dictating = null;
            return report?.(null) ?? Effect.void;
          }),
        ),
      );

    return DictationActivity.of({
      watch: Effect.fn("DictationActivity.watch")(function* (next) {
        report = next;
        if (next === null) {
          const stopping = fiber;
          fiber = undefined;
          if (stopping !== undefined) yield* Fiber.interrupt(stopping);
          return null;
        }
        if (helper === undefined) return null;
        if (fiber === undefined) {
          fiber = yield* run(helper).pipe(
            Effect.repeat(Schedule.spaced("5 seconds")),
            Effect.forkIn(scope),
          );
        }
        return dictating;
      }, watchLock.withPermits(1)),
    });
  }),
);
