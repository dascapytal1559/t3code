import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";

import type { Preferences } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { phoneVoices } from "./activeSpeechEngine";
import { agentVoiceId } from "@t3tools/client-runtime/read-aloud/voice";
import { readAloudVoices } from "./agentVoice";
import { environmentVoiceConnectionAtom, environmentVoiceStatusAtom } from "./environmentVoice";
import { deviceLanguage, pickDefaultVoice } from "./speechEngine";

/** The name of the voice an agent's messages are read in now, as the agent's Voice row shows it. */
export function useAgentVoiceName(agent: ScopedThreadRef): string {
  const gt = useGT();
  const preferences = AsyncResult.getOrElse(
    useAtomValue(mobilePreferencesAtom),
    (): Preferences => ({}),
  );
  const connection = useAtomValue(environmentVoiceConnectionAtom(agent.environmentId));
  const status = AsyncResult.getOrElse(
    useAtomValue(environmentVoiceStatusAtom(agent.environmentId)),
    () => null,
  );
  const projectId = useAtomValue(environmentThreadShells.threadShellAtom(agent))?.projectId;
  const saved = useAtomValue(environmentServerConfigsAtom).get(agent.environmentId)?.settings
    .readAloudAgentVoices[agent.threadId];
  const { environmentVoice, phoneVoice } = readAloudVoices(
    preferences,
    agent,
    agentVoiceId(status?.voices, saved, projectId),
  );
  if (preferences.readAloudSource !== "phone" && connection !== null && status?.state === "ready") {
    const id = environmentVoice ?? status.defaultVoiceId;
    const voice =
      status.voices.find((candidate) => candidate.id === id) ??
      status.voices.find((candidate) => candidate.id === status.defaultVoiceId);
    if (voice) return voice.name;
  }
  const voices = phoneVoices();
  return (
    voices.find((voice) => voice.id === phoneVoice)?.name ??
    pickDefaultVoice(voices, deviceLanguage())?.name ??
    gt`This phone's voice`
  );
}
