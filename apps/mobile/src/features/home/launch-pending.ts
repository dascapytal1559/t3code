import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import { steadyShellsHoldingAtom } from "../../state/threads";
import { workspaceStateAtom } from "../../state/workspace";
import { isWorkspaceCatalogPending } from "../../state/workspaceModel";

/**
 * Fork: true until the launch has opened the first agent's thread or learned there is none. Without
 * a home the list under that thread stays blank meanwhile, so the app does not flash it.
 */
export const launchPendingAtom = Atom.make(true).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:launch-pending"),
);

export function useLaunchPending() {
  return useAtomValue(launchPendingAtom);
}

/** The thread list has every environment's rows it will get for now, so it knows its agents. */
export const threadListSettledAtom = Atom.make((get) => {
  const workspace = get(workspaceStateAtom);
  return (
    !workspace.isLoadingConnections &&
    !isWorkspaceCatalogPending(workspace) &&
    !get(steadyShellsHoldingAtom)
  );
}).pipe(Atom.withLabel("mobile:thread-list-settled"));
