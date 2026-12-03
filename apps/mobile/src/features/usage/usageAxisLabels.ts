import { formatDayShort, formatHourShort } from "@t3tools/shared/usageFormat";
import { formatRelativeHourShort } from "@t3tools/shared/usageFormatCopy";

import type { MessageResolver } from "../../i18n/messages";

import { DEFAULT_LOCALE } from "../../i18n/locales";

const HOUR_MS = 60 * 60 * 1000;

/** Month name in the UI language; English keeps the shared formatter's output. */
export function usageAxisDayLabel(day: string, locale: string): string {
  if (locale === DEFAULT_LOCALE) return formatDayShort(day);
  const [year, month, dayOfMonth] = day.split("-").map((part) => Number(part));
  if (year === undefined || month === undefined || dayOfMonth === undefined) return day;
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(year, month - 1, dayOfMonth));
}

/** Hour in the UI language, with the zone name on a repeated fall-back hour like the shared one. */
export function usageAxisHourLabel(hourStart: string, locale: string, timeZone?: string): string {
  if (locale === DEFAULT_LOCALE) return formatHourShort(hourStart, timeZone);
  const instant = new Date(hourStart);
  if (Number.isNaN(instant.getTime())) return hourStart;
  const zone = timeZone === undefined ? {} : { timeZone };
  const wallHourFormat = new Intl.DateTimeFormat("en-CA", {
    ...zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const wallHour = wallHourFormat.format(instant);
  const isRepeatedHour = [-HOUR_MS, HOUR_MS].some(
    (offset) => wallHourFormat.format(new Date(instant.getTime() + offset)) === wallHour,
  );
  return new Intl.DateTimeFormat(locale, {
    ...zone,
    hour: "numeric",
    ...(isRepeatedHour ? { timeZoneName: "short" as const } : {}),
  }).format(instant);
}

/** An hour as the chart's readout names it: against the window's end, as "3 PM today". */
export function usageReadoutHourLabel(
  hourStart: string,
  windowEnd: string | undefined,
  locale: string,
  timeZone: string,
  resolve: MessageResolver,
): string {
  if (windowEnd === undefined) return usageAxisHourLabel(hourStart, locale, timeZone);
  // English keeps the axis labels' 12-hour clock; other languages take their own.
  const hour12 =
    locale === DEFAULT_LOCALE ||
    new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 !== false;
  return formatRelativeHourShort(hourStart, windowEnd, timeZone, hour12, resolve, locale);
}
