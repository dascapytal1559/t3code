import type { EnvironmentSpeechVoice, ProjectId } from "@t3tools/contracts";

/** The environment voice its catalog gives a project's threads, such as Albert's own. */
export function projectVoice(
  voices: ReadonlyArray<EnvironmentSpeechVoice> | undefined,
  projectId: ProjectId | undefined,
): string | undefined {
  if (projectId === undefined) return undefined;
  return voices?.find((voice) => voice.defaultForProjects?.includes(projectId))?.id;
}

/**
 * The environment voice an agent reads in, ahead of any device's own default: the one saved for
 * it in its environment's settings, else its project's. A saved voice the environment no longer
 * offers is passed over. Undefined leaves the pick to the device, then the environment's default.
 */
export function agentVoiceId(
  voices: ReadonlyArray<EnvironmentSpeechVoice> | undefined,
  saved: string | undefined,
  projectId: ProjectId | undefined,
): string | undefined {
  if (saved !== undefined && (voices === undefined || voices.some((voice) => voice.id === saved))) {
    return saved;
  }
  return projectVoice(voices, projectId);
}

/** The accents voices are offered under, in order, with the storybook characters last. */
const VOICE_ACCENTS = ["en-gb", "en-us", "en-au", "character"] as const;
export type VoiceAccent = (typeof VOICE_ACCENTS)[number];

/**
 * Voices one group per accent, the default voice leading its group; voices of an accent with no
 * group of its own come last, under a null accent.
 */
export function groupVoicesByAccent<Voice extends { readonly id: string; readonly locale: string }>(
  voices: ReadonlyArray<Voice>,
  defaultVoiceId: string,
): ReadonlyArray<{ readonly accent: VoiceAccent | null; readonly voices: ReadonlyArray<Voice> }> {
  const known = new Set<string>(VOICE_ACCENTS);
  const ordered = [...voices].sort(
    (a, b) => Number(b.id === defaultVoiceId) - Number(a.id === defaultVoiceId),
  );
  return [
    ...VOICE_ACCENTS.map((accent) => ({
      accent: accent as VoiceAccent | null,
      voices: ordered.filter((voice) => voice.locale === accent),
    })),
    { accent: null, voices: ordered.filter((voice) => !known.has(voice.locale)) },
  ].filter((group) => group.voices.length > 0);
}

/** The environment voice a message is read in: the id asked for, none for the default, and the voice that reads. */
export interface ChosenVoice {
  readonly id: string | undefined;
  readonly reads: EnvironmentSpeechVoice | undefined;
}

/** The voice a message is reworded for before it reads, or null when it reads the message as written. */
export function performerOf(chosen: ChosenVoice): string | null {
  return chosen.reads?.performs ? chosen.reads.id : null;
}
