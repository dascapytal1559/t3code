import type { EnvironmentSpeechVoice, ProjectId, ScopedThreadRef } from "@t3tools/contracts";

import { scopedThreadKey } from "../../lib/scopedEntities";

/** One agent's own read-aloud voices. Either one unset follows the phone-wide choice. */
export interface AgentVoice {
  /** Which of the environment's voices reads this agent. */
  readonly environmentVoice?: string;
  /** Which of the phone's own voices reads this agent, alone or when the environment can't. */
  readonly phoneVoice?: string;
}

/** Agents' own voices by thread key: a thread keeps its id across app and server restarts. */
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

/** The environment voice its catalog gives a project's threads, such as Albert's own. */
export function projectVoice(
  voices: ReadonlyArray<EnvironmentSpeechVoice> | undefined,
  projectId: ProjectId | undefined,
): string | undefined {
  if (projectId === undefined) return undefined;
  return voices?.find((voice) => voice.defaultForProjects?.includes(projectId))?.id;
}

/**
 * The voices that read a message: the agent's own where it chose one, then the voice its
 * environment gives the agent's project, then the phone-wide choice. Undefined leaves the pick to
 * the engine: the environment's default voice, or the phone's best.
 */
export function readAloudVoices(
  preferences: ReadAloudVoicePreferences,
  agent: ScopedThreadRef | null,
  projectDefault?: string,
): { readonly environmentVoice: string | undefined; readonly phoneVoice: string | undefined } {
  const own = agent === null ? undefined : preferences.readAloudAgentVoices?.[agentVoiceKey(agent)];
  return {
    environmentVoice:
      own?.environmentVoice ?? projectDefault ?? preferences.readAloudEnvironmentVoice,
    phoneVoice: own?.phoneVoice ?? preferences.readAloudVoice,
  };
}

/**
 * The agents' voices with one agent's choice changed. An undefined field goes back to the
 * phone-wide voice; an agent with neither left is dropped.
 */
export function withAgentVoice(
  voices: AgentVoices | undefined,
  key: string,
  change: { readonly [Field in keyof AgentVoice]?: string | undefined },
): AgentVoices | undefined {
  const merged = { ...voices?.[key], ...change };
  const next: AgentVoice = {
    ...(merged.environmentVoice ? { environmentVoice: merged.environmentVoice } : {}),
    ...(merged.phoneVoice ? { phoneVoice: merged.phoneVoice } : {}),
  };
  const { [key]: _removed, ...others } = voices ?? {};
  const result = Object.keys(next).length > 0 ? { ...others, [key]: next } : others;
  return Object.keys(result).length > 0 ? result : undefined;
}

/** The stored agents' voices, keeping only well-formed entries. */
export function sanitizeAgentVoices(value: unknown): AgentVoices | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  let voices: AgentVoices | undefined;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { environmentVoice, phoneVoice } = entry as Record<string, unknown>;
    voices = withAgentVoice(voices, key, {
      environmentVoice: typeof environmentVoice === "string" ? environmentVoice : undefined,
      phoneVoice: typeof phoneVoice === "string" ? phoneVoice : undefined,
    });
  }
  return voices;
}
