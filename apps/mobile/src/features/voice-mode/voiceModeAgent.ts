import { resolveThreadCardHeading } from "@t3tools/client-runtime/thread-card-heading";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import { voiceModeAtom } from "./voiceModeAtom";

type Read = <A>(atom: Atom.Atom<A>) => A;

/** An agent's name as its home tile shows it: its project's agent name, else its thread's title. */
export function readAgentName(get: Read, threadRef: ScopedThreadRef): string | null {
  const thread = get(environmentThreadShells.threadShellAtom(threadRef));
  if (thread === null) return null;
  const project = get(
    environmentProjects.projectAtom({
      environmentId: thread.environmentId,
      projectId: thread.projectId,
    }),
  );
  return resolveThreadCardHeading({
    title: thread.title,
    agentName: project?.agentName,
    projectDisplayName: project?.title ?? null,
  }).heading;
}

/** The name of the agent voice mode belongs to; null while voice mode is off or its thread unknown. */
export const voiceModeAgentNameAtom = Atom.make((get) => {
  const active = get(voiceModeAtom);
  return active === null ? null : readAgentName(get, active.threadRef);
}).pipe(Atom.withLabel("mobile:voice-mode:agent-name"));

/** The app path that opens the agent's thread. */
export function voiceModeAgentPath(threadRef: ScopedThreadRef): string {
  return `/threads/${encodeURIComponent(threadRef.environmentId)}/${encodeURIComponent(threadRef.threadId)}`;
}
