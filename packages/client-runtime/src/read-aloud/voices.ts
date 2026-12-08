import type { EnvironmentSpeechVoice, ProjectId } from "@t3tools/contracts";

/** The environment voice its catalog gives a project's threads, such as Albert's own. */
export function projectVoice(
  voices: ReadonlyArray<EnvironmentSpeechVoice> | undefined,
  projectId: ProjectId | undefined,
): string | undefined {
  if (projectId === undefined) return undefined;
  return voices?.find((voice) => voice.defaultForProjects?.includes(projectId))?.id;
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
