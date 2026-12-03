import {
  throwIfVoiceTranscriptionAborted,
  VoiceInputController,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceRecorder,
} from "@t3tools/client-runtime/voice-input";

import { m } from "../../i18n/messages";
import type { VoiceModeNativeModule } from "../../native/voiceMode";
import type { Preferences, VoiceModeMicrophone } from "../../persistence/mobile-preferences";
import type { ReplyRecorder, ReplyRecorderEvent } from "./voiceModeSession";

export interface ReplyRecorderInput extends Pick<
  VoiceInputControllerDependencies,
  "getTranscriber" | "requestPermission" | "deleteRecording"
> {
  readonly native: Pick<
    VoiceModeNativeModule,
    | "configureRecording"
    | "prepareRecording"
    | "startRecording"
    | "stopRecording"
    | "releaseRecording"
    | "addListener"
  >;
  /** Read as each recording starts, so a change in Settings applies to the next one. */
  readonly microphone: () => VoiceModeMicrophone;
  /** Names the reply box, so a transcript never lands in another thread's. */
  readonly ownerKey: string;
  readonly readText: () => string;
}

/** The microphone voice mode records replies from; unset is the headphones'. */
export function voiceModeMicrophone(
  preferences: Pick<Preferences, "voiceModeMicrophone">,
): VoiceModeMicrophone {
  return preferences.voiceModeMicrophone ?? "headphones";
}

/**
 * Records a spoken reply for voice mode. Dictation's controller transcribes and merges into the
 * reply box; the microphone, and which one records, is voice mode's own: it shares the audio
 * session reading aloud, and its choice decides whether the headphones' presses keep working.
 */
export function createReplyRecorder(input: ReplyRecorderInput): ReplyRecorder & {
  dispose(): void;
} {
  const { native } = input;
  const listeners = new Set<(event: ReplyRecorderEvent) => void>();
  const emit = (event: ReplyRecorderEvent) => {
    for (const listener of listeners) listener(event);
  };
  let uri: string | null = null;
  let phase: VoiceInputPhase = "idle";
  let closing = false;
  // The controller frees the microphone a moment after it reports a recording done; a start
  // made before then would be refused as a second recording.
  let settling: Promise<void> = Promise.resolve();
  let starts = 0;
  let disposed = false;
  const settle = (work: Promise<void> | void) => {
    settling = Promise.resolve(work).then(
      () => {},
      () => {},
    );
  };

  const recorder: VoiceRecorder = {
    get uri() {
      return uri;
    },
    prepareToRecordAsync: async (signal) => {
      uri = await native.prepareRecording();
      if (signal) throwIfVoiceTranscriptionAborted(signal);
    },
    record: () => {
      void native.startRecording().catch(() => controller.interruptRecording());
    },
    stop: () => native.stopRecording(),
  };

  const controller = new VoiceInputController({
    resolve: m,
    recorder,
    getTranscriber: input.getTranscriber,
    requestPermission: input.requestPermission,
    deleteRecording: input.deleteRecording,
    configureRecording: () => native.configureRecording({ microphone: input.microphone() }),
    releaseRecording: () => native.releaseRecording(),
    readDraft: () => {
      const text = input.readText();
      return {
        ownerKey: input.ownerKey,
        text,
        selection: { start: text.length, end: text.length },
      };
    },
    commitDraft: (text) => emit({ type: "transcribed", text }),
    onStateChange: (state) => {
      const previous = phase;
      phase = state.phase;
      if (state.phase === "recording" && previous !== "recording") {
        closing = false;
        emit({ type: "started" });
      } else if (state.phase === "transcribing" && previous === "recording" && !closing) {
        emit({ type: "ended" });
      } else if (state.phase === "error") {
        emit(
          state.errorCode === "no-speech"
            ? { type: "noSpeech" }
            : { type: "failed", message: state.error ?? "" },
        );
        // Voice mode has no error state to dismiss: the cue said it, so clear it for the next press.
        queueMicrotask(() => {
          if (controller.currentState.phase === "error") controller.cancel();
        });
      }
    },
  });

  const subscription = native.addListener("onRecording", (event) => {
    settle(
      controller.handleRecorderStatus({
        isFinished: event.type === "finished",
        hasError: event.type === "error",
        error: event.message ?? null,
        url: event.uri,
      }),
    );
  });

  return {
    start: () => {
      if (disposed) return;
      const start = ++starts;
      void settling.then(() => (start === starts ? controller.start() : undefined));
    },
    finish: () => {
      closing = true;
      settle(controller.stop());
    },
    cancel: () => {
      starts += 1;
      controller.cancel();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      disposed = true;
      starts += 1;
      subscription.remove();
      controller.dispose();
      listeners.clear();
    },
  };
}
