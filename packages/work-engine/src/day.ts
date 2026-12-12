import * as DateTime from "effect/DateTime";

/** The hour the user's day begins, until it becomes data. */
export const DAY_STARTS_AT = 6;

/**
 * The day a schedule counts by: from 06:00 to the next 06:00 on the wall clock. Checks run in the
 * night, often after midnight, and belong to the evening before. The one owner of that rule.
 */
export const scheduleDay = (now: DateTime.Zoned): string =>
  DateTime.formatIsoDate(
    DateTime.toParts(now).hour < DAY_STARTS_AT ? DateTime.subtract(now, { days: 1 }) : now,
  );
