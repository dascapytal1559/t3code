import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { modelPickStartsFresh } from "@t3tools/shared/agentContextPolicy";

import { useProject, useQuietThreadShell } from "../../state/entities";

/**
 * Fork: while a model pick waits to start a new session, the selection the old session still runs
 * on, so the pick can be taken back; null otherwise.
 */
export function useWaitingModelPick(threadRef: ScopedThreadRef): ModelSelection | null {
  const thread = useQuietThreadShell(threadRef);
  const project = useProject(
    thread === null
      ? null
      : { environmentId: threadRef.environmentId, projectId: thread.projectId },
  );
  return thread !== null && modelPickStartsFresh(thread.source, project ?? undefined)
    ? thread.source.modelSelection
    : null;
}
