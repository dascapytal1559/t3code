import type { VoiceModeNativeModule } from "../../native/voiceMode";
import type { SpeechEngine, SpeechUtterance } from "@t3tools/client-runtime/read-aloud/voice";

/**
 * iOS's built-in voices (AVSpeechSynthesizer): on the phone, free, and working while locked and
 * with no connection. `settings` is read for each utterance, so a change applies to the next one.
 */
export function createAppleSpeechEngine(
  native: VoiceModeNativeModule,
  settings: (utterance: SpeechUtterance) => {
    readonly voice: string | null;
    readonly rate: number;
  },
): SpeechEngine {
  return {
    speak: (utterance) => {
      const { voice, rate } = settings(utterance);
      return native.speak(
        utterance.id,
        utterance.text,
        voice === null ? { rate } : { voice, rate },
      );
    },
    stop: () => native.stopSpeaking(),
    subscribe: (listener) => {
      const subscription = native.addListener("onSpeech", (event) => {
        if (event.type === "progress") listener({ ...event, type: "progress" });
        if (event.type === "finish") listener({ type: "finished", id: event.id });
        if (event.type === "cancel") listener({ type: "stopped", id: event.id, replaced: false });
      });
      return () => subscription.remove();
    },
  };
}
