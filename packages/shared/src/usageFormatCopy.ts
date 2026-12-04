import type { UsageSource } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  formatRelativeHourShort as formatRelativeHourShortWith,
  usageSourceMessages as usageSourceMessagesWith,
} from "./usageFormat.ts";
import type { UsageContractMismatch } from "./usageMerge.ts";

/**
 * @public
 * Fork: the clients show no skipped-records sentence; the server still counts and logs them.
 */
export function usageSourceMessages(sources: readonly UsageSource[]): readonly string[] {
  return usageSourceMessagesWith(sources, null);
}

/** @public */
export function formatUsageContractMismatch(
  environmentLabel: string,
  mismatch: Pick<UsageContractMismatch, "direction">,
  resolve: M = mFallback,
): string {
  return mismatch.direction === "serverBehind"
    ? resolve(
        msg`${{ environment: environmentLabel }} runs an older server version and is excluded from totals.`,
      )
    : resolve(
        msg`This client is older than the server on ${{ environment: environmentLabel }}; its usage is excluded from totals.`,
      );
}

/** @public */
export function formatRelativeHourShort(
  hourStart: string,
  relativeTo: string,
  timeZone?: string,
  hour12 = true,
  resolve: M = mFallback,
  locale?: string,
): string {
  return formatRelativeHourShortWith(
    hourStart,
    relativeTo,
    timeZone,
    hour12,
    (hour, daysAgo) =>
      daysAgo === 0 ? resolve(msg`${{ hour }} today`) : resolve(msg`${{ hour }} yesterday`),
    locale,
  );
}
