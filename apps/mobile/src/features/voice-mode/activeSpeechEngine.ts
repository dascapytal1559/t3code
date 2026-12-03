import { speakEnvironmentText } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { voiceModeNative } from "../../native/voiceMode";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { runSpeech } from "../voice-input/voiceDestination";
import { createAppleSpeechEngine } from "./appleSpeechEngine";
import { createEnvironmentSpeechEngine, type VoiceRequest } from "./environmentSpeechEngine";
import { environmentVoiceConnectionAtom } from "./environmentVoice";
import {
  clipRate,
  deviceLanguage,
  resolveVoice,
  speechRate,
  type SpeechEngine,
  type SpeechVoice,
} from "./speechEngine";

/**
 * How long one piece of a message may take to come back before the phone's voice reads on. A
 * voice's first use includes the environment fetching it, which takes a few seconds.
 */
const VOICE_REQUEST_TIMEOUT_MS = 10_000;

export function readAloudPreferences(): Preferences {
  const current = appAtomRegistry.get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(current) ? current.value : {};
}

/** The phone's own voices. Read each time: one downloaded in iOS Settings appears at once. */
export function phoneVoices(): ReadonlyArray<SpeechVoice> {
  return voiceModeNative?.voices() ?? [];
}

function environmentVoice(environmentId: EnvironmentId): VoiceRequest | null {
  if (readAloudPreferences().readAloudSource === "phone") return null;
  const prepared = appAtomRegistry.get(environmentVoiceConnectionAtom(environmentId));
  if (prepared === null) return null;
  return (text) => {
    const { readAloudEnvironmentVoice } = readAloudPreferences();
    const timeout = Promise.withResolvers<never>();
    const timer = setTimeout(
      () => timeout.reject(new Error("The environment's voice took too long.")),
      VOICE_REQUEST_TIMEOUT_MS,
    );
    return Promise.race([
      runSpeech(speakEnvironmentText(prepared, text, readAloudEnvironmentVoice)),
      timeout.promise,
    ]).finally(() => clearTimeout(timer));
  };
}

/**
 * The engine that reads aloud: the voice of the environment a message came from, with the phone's
 * built-in voice whenever that one is switched off, missing or out of reach. Swapping the
 * text-to-speech model, or adding another engine, is a change to this file.
 */
export const speechEngine: SpeechEngine | null = voiceModeNative
  ? createEnvironmentSpeechEngine({
      player: {
        enqueue: voiceModeNative.enqueueClip.bind(voiceModeNative),
        stop: voiceModeNative.stopClips.bind(voiceModeNative),
        subscribe: (listener) => {
          const subscription = voiceModeNative!.addListener("onClip", listener);
          return () => subscription.remove();
        },
      },
      fallback: createAppleSpeechEngine(voiceModeNative, () => {
        const { readAloudVoice, readAloudSpeed } = readAloudPreferences();
        return {
          voice: resolveVoice(phoneVoices(), readAloudVoice ?? null, deviceLanguage()),
          rate: speechRate(readAloudSpeed),
        };
      }),
      request: environmentVoice,
      rate: () => clipRate(readAloudPreferences().readAloudSpeed),
    })
  : null;
