import { isCrewOf } from "@t3tools/client-runtime/coordinator-group";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useQuietThreadShell } from "../../state/entities";

/**
 * The coordinator a worker's thread replies to, or null when the thread keeps its composer: it is
 * not crew, or an approval or question needs the composer, as on the desktop.
 */
export function useCrewReplyCoordinator(
  thread: EnvironmentThreadShell | null,
  composerNeeded: boolean,
): EnvironmentThreadShell | null {
  const coordinator = useQuietThreadShell(
    thread?.crewOf === undefined ? null : scopeThreadRef(thread.environmentId, thread.crewOf),
  );
  return !composerNeeded && thread !== null && isCrewOf(thread, coordinator) ? coordinator : null;
}
