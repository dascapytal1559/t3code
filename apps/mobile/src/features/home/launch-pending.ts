import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import { steadyShellsHoldingAtom } from "../../state/threads";
import { workspaceStateAtom } from "../../state/workspace";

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

/**
 * The thread list has every environment's rows it will get for now, so it knows its agents. Only
 * a first connection attempt or a connected sync is waited for: a retry after a failure (a laptop
 * asleep) can take hours.
 */
export const threadListSettledAtom = Atom.make((get) => {
  const workspace = get(workspaceStateAtom);
  if (workspace.isLoadingConnections) return false;
  const owed =
    workspace.networkStatus !== "offline" &&
    (workspace.hasSyncingConnectedEnvironment ||
      workspace.connectingEnvironments.some(
        (environment) => environment.connectionState === "connecting",
      ));
  return !owed && !get(steadyShellsHoldingAtom);
}).pipe(Atom.withLabel("mobile:thread-list-settled"));
