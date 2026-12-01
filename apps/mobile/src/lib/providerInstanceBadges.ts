import { shouldShowInstanceBadge } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProvider, ServerSettings } from "@t3tools/contracts";
import {
  providerAccountBadgeNumber,
  providerAccountNumbers,
  providerInstanceRegistryAgentId,
} from "@t3tools/shared/usageLimits";

export interface ProviderInstanceBadge {
  readonly showBadge: boolean;
  /** The account's place among its provider's accounts; null for a lone account, whose badge is a dot. */
  readonly accountNumber: number | null;
}

type BadgeProvider = Pick<
  ServerProvider,
  "instanceId" | "driver" | "enabled" | "displayName" | "accentColor"
>;

/** Fork: an account badge reads 1, 2, 3 in Settings › Providers order, as on the desktop. */
export function resolveProviderInstanceBadges(
  config:
    | {
        readonly providers: ReadonlyArray<BadgeProvider>;
        readonly settings: Pick<ServerSettings, "providerInstances">;
      }
    | null
    | undefined,
): ReadonlyMap<string, ProviderInstanceBadge> {
  if (!config) return new Map();
  const { providerInstances } = config.settings;
  const numbers = providerAccountNumbers(config.providers, providerInstances);
  const entries = config.providers.map((provider) => ({
    instanceId: provider.instanceId,
    driverKind: provider.driver,
    enabled: provider.enabled,
    accentColor: provider.accentColor,
    acpRegistryAgentId: providerInstanceRegistryAgentId(providerInstances, provider.instanceId),
  }));
  return new Map(
    entries.map((entry) => [
      entry.instanceId,
      {
        showBadge: shouldShowInstanceBadge(entry, entries),
        accountNumber: providerAccountBadgeNumber(numbers.get(entry.instanceId)),
      },
    ]),
  );
}
