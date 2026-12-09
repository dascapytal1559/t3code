import type { ScopedThreadRef } from "@t3tools/contracts";

import { scopedThreadKey } from "../../lib/scopedEntities";

/**
 * One agent's own phone voice, which reads it alone or when its environment can't; unset follows
 * the phone-wide choice. Its environment voice is saved in that environment's settings
 * (`readAloudAgentVoices`), so every client reads it in the same one.
 */
export interface AgentVoice {
  readonly phoneVoice?: string;
}

/** Agents' own phone voices by thread key: a thread keeps its id across app and server restarts. */
export type AgentVoices = Readonly<Record<string, AgentVoice>>;

/** The read-aloud choices a reading is resolved from. */
export interface ReadAloudVoicePreferences {
  readonly readAloudVoice?: string;
  readonly readAloudEnvironmentVoice?: string;
  readonly readAloudAgentVoices?: AgentVoices;
}

export function agentVoiceKey(agent: ScopedThreadRef): string {
  return scopedThreadKey(agent.environmentId, agent.threadId);
}

/**
 * The voices that read a message: the environment voice its environment gives the agent (saved
 * for it, else its project's; `agentVoiceId`), else the phone-wide choice, and the agent's own
 * phone voice, else the phone-wide one. Undefined leaves the pick to the engine: the
 * environment's default voice, or the phone's best.
 */
export function readAloudVoices(
  preferences: ReadAloudVoicePreferences,
  agent: ScopedThreadRef | null,
  agentEnvironmentVoice?: string,
): { readonly environmentVoice: string | undefined; readonly phoneVoice: string | undefined } {
  const own = agent === null ? undefined : preferences.readAloudAgentVoices?.[agentVoiceKey(agent)];
  return {
    environmentVoice: agentEnvironmentVoice ?? preferences.readAloudEnvironmentVoice,
    phoneVoice: own?.phoneVoice ?? preferences.readAloudVoice,
  };
}

/** The agents' phone voices with one agent's changed; undefined returns it to the phone-wide one. */
export function withAgentVoice(
  voices: AgentVoices | undefined,
  key: string,
  phoneVoice: string | undefined,
): AgentVoices | undefined {
  const { [key]: _removed, ...others } = voices ?? {};
  const result = phoneVoice ? { ...others, [key]: { phoneVoice } } : others;
  return Object.keys(result).length > 0 ? result : undefined;
}

/** The stored agents' phone voices, keeping only well-formed entries. */
export function sanitizeAgentVoices(value: unknown): AgentVoices | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  let voices: AgentVoices | undefined;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { phoneVoice } = entry as Record<string, unknown>;
    if (typeof phoneVoice === "string") voices = withAgentVoice(voices, key, phoneVoice);
  }
  return voices;
}
