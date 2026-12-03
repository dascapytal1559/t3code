import { speakEnvironmentText } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";

import { voiceModeNative } from "../../native/voiceMode";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentThreadShells } from "../../state/threads";
import { runSpeech } from "../voice-input/voiceDestination";
import { projectVoice, readAloudVoices } from "./agentVoice";
import { createAppleSpeechEngine } from "./appleSpeechEngine";
import {
  createEnvironmentSpeechEngine,
  type EnvironmentSpeechDependencies,
} from "./environmentSpeechEngine";
import { environmentVoiceConnectionAtom, environmentVoiceStatusAtom } from "./environmentVoice";
import {
  clipRate,
  deviceLanguage,
  resolveVoice,
  speechRate,
  type SpeechEngine,
  type SpeechVoice,
} from "./speechEngine";
import { untilAborted } from "./untilAborted";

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

/**
 * The environment voice an agent is read in, with the cues it performs: its own choice, else the
 * voice its environment gives its project, else Settings. No cues while the phone reads instead.
 */
export async function environmentVoiceFor(
  environmentId: EnvironmentId,
  agent: ScopedThreadRef | null,
): Promise<{ readonly id: string | undefined; readonly cues: ReadonlyArray<string> }> {
  const status = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, environmentVoiceStatusAtom(environmentId)).pipe(
      Effect.orElseSucceed(() => null),
    ),
  );
  const projectId =
    agent === null
      ? undefined
      : appAtomRegistry.get(environmentThreadShells.threadShellAtom(agent))?.projectId;
  const preferences = readAloudPreferences();
  const id = readAloudVoices(
    preferences,
    agent,
    projectVoice(status?.voices, projectId),
  ).environmentVoice;
  const reads = status?.voices.find((voice) => voice.id === (id ?? status.defaultVoiceId));
  const usesEnvironment =
    preferences.readAloudSource !== "phone" &&
    appAtomRegistry.get(environmentVoiceConnectionAtom(environmentId)) !== null;
  return { id, cues: usesEnvironment ? (reads?.cues ?? []) : [] };
}

const environmentVoice: EnvironmentSpeechDependencies["request"] = (speaker) => {
  if (readAloudPreferences().readAloudSource === "phone") return null;
  const prepared = appAtomRegistry.get(environmentVoiceConnectionAtom(speaker.environmentId));
  if (prepared === null) return null;
  return async (text) => {
    const abort = new AbortController();
    const timer = setTimeout(
      () => abort.abort(new Error("The environment's voice took too long.")),
      VOICE_REQUEST_TIMEOUT_MS,
    );
    try {
      const voice = await untilAborted(
        environmentVoiceFor(speaker.environmentId, speaker.agent),
        abort.signal,
      );
      return await untilAborted(
        runSpeech(speakEnvironmentText(prepared, text, voice.id), abort.signal),
        abort.signal,
      );
    } finally {
      clearTimeout(timer);
    }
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
