import { voiceModeNative, type VoiceModeNativeModule } from "../../native/voiceMode";
import type { SpeechEngine } from "./speechEngine";

/** iOS's built-in voices (AVSpeechSynthesizer): on the phone, free, and working while locked. */
export function createAppleSpeechEngine(native: VoiceModeNativeModule): SpeechEngine {
  return {
    voices: () => native.voices(),
    speak: ({ id, text, voice, rate }) =>
      native.speak(id, text, voice === null ? { rate } : { voice, rate }),
    stop: () => native.stopSpeaking(),
    subscribe: (listener) => {
      const subscription = native.addListener("onSpeech", (event) => {
        if (event.type === "progress") listener({ ...event, type: "progress" });
        if (event.type === "finish") listener({ type: "finished", id: event.id });
        if (event.type === "cancel") listener({ type: "stopped", id: event.id });
      });
      return () => subscription.remove();
    },
  };
}

/** Null where the phone cannot speak: Android, and iOS builds made before voice mode. */
export const appleSpeechEngine: SpeechEngine | null = voiceModeNative
  ? createAppleSpeechEngine(voiceModeNative)
  : null;
