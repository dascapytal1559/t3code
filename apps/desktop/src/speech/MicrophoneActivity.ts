import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as AppleSpeech from "./AppleSpeech.ts";

export type MicrophoneReport = (recording: boolean) => Effect.Effect<void>;

/**
 * Whether any app on the Mac is recording, such as a dictation app like OpenSuperWhisper. Read
 * aloud pauses on it so it neither talks over the user nor is picked up by the microphone.
 */
export class MicrophoneActivity extends Context.Service<
  MicrophoneActivity,
  {
    /**
     * Reports every change to `report` from now on, or stops with null. Returns what is known
     * now: null until the helper first answers, and always where it cannot run.
     */
    readonly watch: (report: MicrophoneReport | null) => Effect.Effect<boolean | null>;
  }
>()("@t3tools/desktop/speech/MicrophoneActivity") {}

export const layer = Layer.effect(
  MicrophoneActivity,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const hostEnvironment = yield* HostProcess.Environment;
    const helper = yield* AppleSpeech.helperPath;
    const scope = yield* Effect.scope;

    let report: MicrophoneReport | null = null;
    let recording: boolean | null = null;
    let fiber: Fiber.Fiber<void> | undefined;
    let running = false;

    // The helper stays alive while its stdin is open; leaving the scope closes it.
    const run = (path: string) =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(path, ["microphone"], { env: hostEnvironment, stderr: "ignore" }),
          );
          yield* handle.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.filter((line) => line === "0" || line === "1"),
            Stream.runForEach((line) => {
              recording = line === "1";
              return report?.(recording) ?? Effect.void;
            }),
          );
        }),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Microphone activity helper stopped", { cause }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            recording = null;
            running = false;
          }),
        ),
      );

    return MicrophoneActivity.of({
      watch: Effect.fn("MicrophoneActivity.watch")(function* (next) {
        report = next;
        if (next === null) {
          if (fiber !== undefined) yield* Fiber.interrupt(fiber);
          fiber = undefined;
          return null;
        }
        if (helper === undefined) return null;
        if (!running) {
          running = true;
          fiber = yield* run(helper).pipe(Effect.forkIn(scope));
        }
        return recording;
      }),
    });
  }),
);
