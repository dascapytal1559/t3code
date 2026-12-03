import {
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  type UsageProviderKind,
} from "@t3tools/contracts";
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { providerColors } from "./providerColors";
import { useUsageInk } from "./usageInk";

export const PROVIDER_ORDER: readonly UsageProviderKind[] = [
  "codex",
  "claude",
  "grok",
  "cursor",
  "opencode",
  "antigravity",
  "pi",
  "muse",
];

export function usageProviderKind(driver: string): UsageProviderKind | null {
  if (driver === "claudeAgent") return "claude";
  return PROVIDER_ORDER.find((kind) => kind === driver) ?? null;
}

/** The driver whose icon stands for a usage provider. */
export function usageProviderDriver(provider: UsageProviderKind): string {
  return provider === "claude" ? "claudeAgent" : provider;
}

export const PROVIDER_LABEL: Record<UsageProviderKind, string> = {
  claude: "Claude Code",
  codex: "Codex",
  // Every Grok instance and a hub's xAI accounts count here; see `providerInstanceUsageDriver`.
  grok: "Grok",
  cursor: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")] ?? "Grok Build",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  muse: "Muse Code",
};

/** What a limits pool or account of this driver is called; Grok has no provider of its own now. */
export function limitsDriverLabel(driver: string): string {
  const kind = usageProviderKind(driver);
  return getProviderClient(driver)?.label ?? (kind ? PROVIDER_LABEL[kind] : driver);
}

/** Provider colours as the desktop draws them: Codex and Grok in the theme's own text colour. */
export function useProviderColors(): Record<UsageProviderKind, string> {
  const ink = useUsageInk();
  return {
    ...providerColors(useAppearancePreferences().themeAppearance),
    codex: ink.paint({ ink: 100 }),
    grok: ink.paint({ ink: 72 }),
  };
}
