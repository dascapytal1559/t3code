import type { EnvironmentSpeechVoice, ProjectId } from "@t3tools/contracts";

/** The environment voice its catalog gives a project's threads, such as Albert's own. */
export function projectVoice(
  voices: ReadonlyArray<EnvironmentSpeechVoice> | undefined,
  projectId: ProjectId | undefined,
): string | undefined {
  if (projectId === undefined) return undefined;
  return voices?.find((voice) => voice.defaultForProjects?.includes(projectId))?.id;
}
