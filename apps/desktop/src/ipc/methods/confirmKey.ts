import {
  DesktopConfirmKeyMakeResultSchema,
  DesktopConfirmKeySignInputSchema,
  DesktopConfirmKeySignResultSchema,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as AppleSpeech from "../../speech/AppleSpeech.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const MakeOutput = Schema.Struct({ key: Schema.String, publicKey: Schema.String });
const SignOutput = Schema.Struct({ signature: Schema.String });
const encodeSignInput = Schema.encodeEffect(
  Schema.fromJsonString(DesktopConfirmKeySignInputSchema),
);

const refused = (message: string) => ({ ok: false as const, message });

/** Runs native/confirm-key, which ships beside the speech helper. */
const run = <A extends object>(command: "make" | "sign", output: Schema.Codec<A, A>, input = "") =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const speech = yield* AppleSpeech.helperPath;
      if (speech === undefined) return refused("This Mac cannot confirm. It needs macOS 26.");
      const handle = yield* spawner.spawn(
        ChildProcess.make(path.join(path.dirname(speech), "T3 Code (Fork)"), [command], {
          stdin: Stream.make(new TextEncoder().encode(input)),
        }),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
          handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      // 2: the owner closed the prompt.
      if (Number(exitCode) === 2) return refused("");
      if (Number(exitCode) !== 0) return refused(stderr.trim() || "macOS could not confirm.");
      const value = yield* Schema.decodeEffect(Schema.fromJsonString(output))(stdout);
      return { ok: true as const, ...value };
    }),
  ).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("The confirm key helper did not run", { cause }).pipe(
        Effect.as(refused("macOS could not confirm.")),
      ),
    ),
  );

export const confirmKeyMake = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CONFIRM_KEY_MAKE_CHANNEL,
  payload: Schema.Void,
  result: DesktopConfirmKeyMakeResultSchema,
  handler: Effect.fn("desktop.ipc.confirmKey.make")(function* () {
    return yield* run("make", MakeOutput);
  }),
});

export const confirmKeySign = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CONFIRM_KEY_SIGN_CHANNEL,
  payload: DesktopConfirmKeySignInputSchema,
  result: DesktopConfirmKeySignResultSchema,
  handler: Effect.fn("desktop.ipc.confirmKey.sign")(function* (input) {
    return yield* run("sign", SignOutput, yield* encodeSignInput(input).pipe(Effect.orDie));
  }),
});
