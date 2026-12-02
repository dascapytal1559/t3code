import {
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  type UsageProviderKind,
} from "@t3tools/contracts";
import type { PaintUsageSplit } from "@t3tools/client-runtime/usage-breakdowns";
import { usageSplitHex } from "@t3tools/client-runtime/usage-split-palette";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { providerColors } from "./providerColors";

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
  grok: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("grok")] ?? "Grok",
  cursor: PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")] ?? "Grok Build",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  pi: "Pi",
  muse: "Muse Code",
};

export function useProviderColors(): Record<UsageProviderKind, string> {
  return providerColors(useAppearancePreferences().themeAppearance);
}

// The screen's text over its background, which split greys mix as on web.
const LIGHT_GROUND = { foreground: "#27272a", background: "#fcfcfc" };
const DARK_GROUND = { foreground: "#f5f5f5", background: "#0a0a0a" };

/** Draws a usage split colour as hex in the current theme. */
export function useUsageSplitPaint(): PaintUsageSplit {
  const dark = useAppearancePreferences().themeAppearance === "dark";
  return (color) => usageSplitHex(color, dark, dark ? DARK_GROUND : LIGHT_GROUND);
}
