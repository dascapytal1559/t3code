import { msg } from "gt-react";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { USAGE_PERIODS, type UsagePeriodDays } from "@t3tools/client-runtime/usage-periods";
import type { UsageChartMetric } from "./UsageProviderChart";
import { resolveShortcutCommand, type ShortcutEventLike } from "../../keybindings";

export type UsageMetric = UsageChartMetric | "limits";
export const METRIC_OPTIONS = [
  { value: "cost", label: msg("Cost"), command: "usage.cost" },
  { value: "tokens", label: msg("Tokens"), command: "usage.tokens" },
  { value: "limits", label: msg("Limits"), command: "usage.limits" },
] as const satisfies readonly { value: UsageMetric; label: string; command: KeybindingCommand }[];

/** The Limits tab's name, which reads "Quotas" while "Show quota as used" is on. */
export function metricOptionLabel(option: (typeof METRIC_OPTIONS)[number], showUsed: boolean) {
  return option.value === "limits" && showUsed ? msg("Quotas") : option.label;
}

const PERIOD_COMMANDS = {
  1: "usage.period.day",
  7: "usage.period.week",
  30: "usage.period.month",
  90: "usage.period.quarter",
  180: "usage.period.halfYear",
  365: "usage.period.year",
} as const satisfies Record<UsagePeriodDays, KeybindingCommand>;

export const WINDOW_OPTIONS = USAGE_PERIODS.map((period) => ({
  ...period,
  command: PERIOD_COMMANDS[period.days],
}));

export function resolveUsageShortcut(
  event: ShortcutEventLike & { target: EventTarget | null },
  keybindings: ResolvedKeybindingsConfig,
) {
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable ||
      target.closest(
        '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal])',
      ) ||
      (event.key.startsWith("Arrow") &&
        target.closest('[aria-haspopup]:not([aria-haspopup="false"]), [role="radiogroup"]')))
  ) {
    return null;
  }

  return resolveShortcutCommand(event, keybindings, {
    context: { usagePageOpen: true },
  });
}
