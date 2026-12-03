import { speakEnvironmentText } from "@t3tools/client-runtime/voice-input";
import { AsyncResult } from "effect/reactivity";

import { voiceModeNative } from "../../native/voiceMode";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { runSpeech } from "../voice-input/voiceDestination";
import { readAloudVoices } from "./agentVoice";
import { createAppleSpeechEngine } from "./appleSpeechEngine";
import {
  createEnvironmentSpeechEngine,
  type EnvironmentSpeechDependencies,
} from "./environmentSpeechEngine";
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

const environmentVoice: EnvironmentSpeechDependencies["request"] = (speaker) => {
  if (readAloudPreferences().readAloudSource === "phone") return null;
  const prepared = appAtomRegistry.get(environmentVoiceConnectionAtom(speaker.environmentId));
  if (prepared === null) return null;
  return (text) => {
    const voice = readAloudVoices(readAloudPreferences(), speaker.agent).environmentVoice;
    const timeout = Promise.withResolvers<never>();
    const timer = setTimeout(
      () => timeout.reject(new Error("The environment's voice took too long.")),
      VOICE_REQUEST_TIMEOUT_MS,
    );
    return Promise.race([
      runSpeech(speakEnvironmentText(prepared, text, voice)),
      timeout.promise,
    ]).finally(() => clearTimeout(timer));
  };
};

/**
 * The engine that reads aloud: the voice of the environment a message came from, with the phone's
 * built-in voice whenever that one is switched off, missing or out of reach. Each is the agent's
 * own choice where it has one. Swapping the text-to-speech model, or adding another engine, is a
 * change to this file.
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
      fallback: createAppleSpeechEngine(voiceModeNative, (utterance) => {
        const preferences = readAloudPreferences();
        const { phoneVoice } = readAloudVoices(preferences, utterance.agent);
        return {
          voice: resolveVoice(phoneVoices(), phoneVoice ?? null, deviceLanguage()),
          rate: speechRate(preferences.readAloudSpeed),
        };
      }),
      request: environmentVoice,
      rate: () => clipRate(readAloudPreferences().readAloudSpeed),
    })
  : null;
