import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  LIMITS_LIVE_REFRESH_INTERVAL_MS,
  refreshUsageLimits,
} from "@t3tools/client-runtime/state/usage";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { useContext, useEffect } from "react";

import { serverEnvironment } from "../../state/server";

/**
 * Whether the last finished limits refresh for an environment failed. Not kept
 * alive: the limits view mounts it, and leaving the view forgets old failures.
 */
const limitsRefreshFailedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(false).pipe(Atom.withLabel(`mobile:limits-refresh-failed:${environmentId}`)),
);

export async function refreshEnvironmentLimits(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  options: { readonly automatic?: boolean } = {},
): Promise<void> {
  // One refresh runs per environment at a time, so results land in the order
  // they were started and the newest outcome always wins.
  const result = await refreshUsageLimits(
    environmentId,
    () =>
      runAtomCommand(
        registry,
        serverEnvironment.refreshProviders,
        { environmentId, input: { limitsOnly: true, fresh: options.automatic !== true } },
        { reportFailure: false },
      ),
    options.automatic,
  );
  if (result === undefined) return;
  registry.set(limitsRefreshFailedAtom(environmentId), result._tag === "Failure");
}

function splitEnvironmentIds(key: string): EnvironmentId[] {
  return key === "" ? [] : (JSON.parse(key) as string[]).map((id) => EnvironmentId.make(id));
}

/**
 * While `shown`, reads limits at once (so also on each return to the screen or the app) and
 * again on an interval; refreshUsageLimits spaces automatic reads per environment.
 * `environmentIds` is an `environmentIdsKey`, so equal selections compare equal.
 */
export function useLimitsLiveRefresh(environmentIds: string, shown: boolean): void {
  const registry = useContext(RegistryContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads provider limits from the server while the limits view is in front
  useEffect(() => {
    if (!shown) return;
    const refresh = () => {
      for (const environmentId of splitEnvironmentIds(environmentIds)) {
        void refreshEnvironmentLimits(registry, environmentId, { automatic: true });
      }
    };
    refresh();
    const timer = setInterval(refresh, LIMITS_LIVE_REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [registry, environmentIds, shown]);
}

export const limitsRefreshFailuresAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) =>
    splitEnvironmentIds(environmentIds).filter((environmentId) =>
      get(limitsRefreshFailedAtom(environmentId)),
    ),
  ),
);
