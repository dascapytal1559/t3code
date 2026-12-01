import { AppState } from "react-native";

import {
  throwIfVoiceTranscriptionAborted,
  type PreparedVoiceTranscription,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";

export type AppStateSource = {
  readonly currentState: string | null | undefined;
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
};

/**
 * A recording can end while the app is in the background (the time limit, an interruption).
 * iOS may suspend the app once the microphone is released, so its transcription waits for the
 * app to return instead of being cut off partway.
 */
export function transcribeInForeground(
  transcriber: VoiceTranscriber,
  appState: AppStateSource = AppState,
): VoiceTranscriber {
  return {
    prepare: async (options) => {
      const prepared = await transcriber.prepare(options);
      const deferred: PreparedVoiceTranscription = {
        // Preparation can settle the locale later, so read it through.
        get locale() {
          return prepared.locale;
        },
        ...(prepared.start ? { start: prepared.start } : {}),
        ...(prepared.streaming ? { streaming: prepared.streaming } : {}),
        transcribe: async (uri, transcribeOptions) => {
          await untilForeground(appState, transcribeOptions.signal);
          return prepared.transcribe(uri, transcribeOptions);
        },
      };
      return deferred;
    },
  };
}

function untilForeground(appState: AppStateSource, signal: AbortSignal): Promise<void> {
  throwIfVoiceTranscriptionAborted(signal);
  if (appState.currentState !== "background") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = () => {
      subscription.remove();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      try {
        throwIfVoiceTranscriptionAborted(signal);
      } catch (error) {
        reject(error);
      }
    };
    const subscription = appState.addEventListener("change", (state) => {
      if (state === "background") return;
      finish();
      resolve();
    });
    signal.addEventListener("abort", abort, { once: true });
  });
}
