import {
  agentVoiceId,
  createEnvironmentSpeechEngine,
  timedVoiceRequest,
  type ChosenVoice,
  type EnvironmentSpeechDependencies,
  type SpeechEngine,
} from "@t3tools/client-runtime/read-aloud/voice";
import { speakEnvironmentText } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";

import { voiceModeNative } from "../../native/voiceMode";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { runSpeech } from "../voice-input/voiceDestination";
import { readAloudVoices } from "./agentVoice";
import { createAppleSpeechEngine } from "./appleSpeechEngine";
import { environmentVoiceConnectionAtom, environmentVoiceStatusAtom } from "./environmentVoice";
import {
  clipRate,
  deviceLanguage,
  resolveVoice,
  speechRate,
  type SpeechVoice,
} from "./speechEngine";

export function readAloudPreferences(): Preferences {
  const current = appAtomRegistry.get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(current) ? current.value : {};
}

/** The phone's own voices. Read each time: one downloaded in iOS Settings appears at once. */
export function phoneVoices(): ReadonlyArray<SpeechVoice> {
  return voiceModeNative?.voices() ?? [];
}

/**
 * The environment voice an agent is read in: the one saved for it on its environment, else its
 * project's, else Settings. None reads while the phone reads instead.
 */
export async function environmentVoiceFor(
  environmentId: EnvironmentId,
  agent: ScopedThreadRef | null,
): Promise<ChosenVoice> {
  const status = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, environmentVoiceStatusAtom(environmentId)).pipe(
      Effect.orElseSucceed(() => null),
    ),
  );
  const projectId =
    agent === null
      ? undefined
      : appAtomRegistry.get(environmentThreadShells.threadShellAtom(agent))?.projectId;
  const saved =
    agent === null
      ? undefined
      : appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.settings
          .readAloudAgentVoices[agent.threadId];
  const preferences = readAloudPreferences();
  const id = readAloudVoices(
    preferences,
    agent,
    agentVoiceId(status?.voices, saved, projectId),
  ).environmentVoice;
  const reads = status?.voices.find((voice) => voice.id === (id ?? status.defaultVoiceId));
  const usesEnvironment =
    preferences.readAloudSource !== "phone" &&
    appAtomRegistry.get(environmentVoiceConnectionAtom(environmentId)) !== null;
  return { id, reads: usesEnvironment ? reads : undefined };
}

const environmentVoice: EnvironmentSpeechDependencies["request"] = (speaker) => {
  if (readAloudPreferences().readAloudSource === "phone") return null;
  const prepared = appAtomRegistry.get(environmentVoiceConnectionAtom(speaker.environmentId));
  if (prepared === null) return null;
  return timedVoiceRequest(
    () => environmentVoiceFor(speaker.environmentId, speaker.agent),
    (text, voiceId, signal) => runSpeech(speakEnvironmentText(prepared, text, voiceId), signal),
  );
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
