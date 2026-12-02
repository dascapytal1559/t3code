import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

/** The periods the Usage page offers, in days; the past 24 hours draws hours, the rest days. */
export const USAGE_PERIODS = [
  { days: 1, label: msg("Past 24h") },
  { days: 7, label: msg("7 days") },
  { days: 30, label: msg("30 days") },
  { days: 90, label: msg("90 days") },
  { days: 180, label: msg("6 months") },
  { days: 365, label: msg("12 months") },
] as const;

export type UsagePeriodDays = (typeof USAGE_PERIODS)[number]["days"];

export function usageChartTitle(
  metric: "cost" | "tokens",
  hourly: boolean,
  dayCount: number,
  resolve: MFunctionType = mFallback,
): string {
  if (hourly) {
    return metric === "tokens"
      ? resolve(msg("Processed tokens, last 24 hours"))
      : resolve(msg("Cost, last 24 hours"));
  }
  const option = USAGE_PERIODS.find((candidate) => candidate.days === dayCount);
  const period = option
    ? resolve(option.label)
    : resolve(msg("{count, plural, one {{count} day} other {{count} days}}", { count: dayCount }));
  return metric === "tokens"
    ? resolve(msg("Daily processed tokens over {period}", { period }))
    : resolve(msg("Daily cost over {period}", { period }));
}
