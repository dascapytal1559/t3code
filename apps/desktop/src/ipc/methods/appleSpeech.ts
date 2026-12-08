import {
  DesktopAppleSpeechResultSchema,
  DesktopAppleSpeechTranscribeInputSchema,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as AppleSpeech from "../../speech/AppleSpeech.ts";
import * as DictationActivity from "../../speech/DictationActivity.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const appleSpeechAvailable = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_AVAILABLE_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(Schema.String),
  handler: Effect.fn("desktop.ipc.appleSpeech.available")(function* () {
    return yield* (yield* AppleSpeech.AppleSpeech).supportedLocales;
  }),
});

export const appleSpeechPrepare = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_PREPARE_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(64)),
  result: DesktopAppleSpeechResultSchema,
  handler: Effect.fn("desktop.ipc.appleSpeech.prepare")(function* (locale) {
    return yield* (yield* AppleSpeech.AppleSpeech).prepare(locale);
  }),
});

export const appleSpeechTranscribe = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.APPLE_SPEECH_TRANSCRIBE_CHANNEL,
  payload: DesktopAppleSpeechTranscribeInputSchema,
  result: DesktopAppleSpeechResultSchema,
  handler: Effect.fn("desktop.ipc.appleSpeech.transcribe")(function* ({ locale, pcm }) {
    return yield* (yield* AppleSpeech.AppleSpeech).transcribe(locale, pcm);
  }),
});

export const dictationActivityWatch = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.DICTATION_ACTIVITY_WATCH_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.dictationActivity.watch")(function* (on) {
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    return yield* (yield* DictationActivity.DictationActivity).watch(
      on
        ? (app) =>
            electronWindow.sendAll(IpcChannels.DICTATION_ACTIVITY_CHANNEL, app).pipe(Effect.ignore)
        : null,
    );
  }),
});
