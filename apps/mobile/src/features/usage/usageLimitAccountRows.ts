import {
  displayLimitWindows,
  isModelScopedWindow,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails } from "@t3tools/shared/usageLimitsCopy";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export interface LimitAccountRow {
  readonly account: LimitAccount;
  /** One per column, the account's pool member; null where it does not report that window. */
  readonly cells: ReadonlyArray<LimitPoolMember | null>;
}

/**
 * Fork: a provider's limits as a table: a row per account, a column per window. The lead column
 * comes first and takes the row's spare width: the account-wide weekly, or the provider's first
 * window when it has none. Each model's share of the weekly (Fable's), the session and any other
 * window follow as narrow side columns. Claude's monthly spend is money, not quota, so it stays off.
 */
export function limitAccountTable(pool: LimitPool): {
  readonly columns: readonly LimitPoolWindow[];
  readonly rows: readonly LimitAccountRow[];
} {
  const windows = displayLimitWindows(pool).filter((window) => window.id !== "monthly_spend");
  const lead = windows.find(isAccountWeekly) ?? windows[0];
  const side = windows.filter((window) => window !== lead);
  const columns = lead
    ? [
        lead,
        ...side.filter(isModelScopedWindow),
        ...side.filter((window) => window.kind === "session"),
        ...side.filter((window) => !isModelScopedWindow(window) && window.kind !== "session"),
      ]
    : [];
  return {
    columns,
    rows: pool.accounts.map((account) => ({
      account,
      cells: columns.map(
        (column) => column.members.find((member) => member.account.key === account.key) ?? null,
      ),
    })),
  };
}

function isAccountWeekly(window: Pick<LimitPoolWindow, "id" | "kind">): boolean {
  return window.kind === "weekly" && !isModelScopedWindow(window);
}

/**
 * Fork: a column's heading, short enough for a side column: "Fable" for a model's share, "5h" for
 * the session, Cursor's names for its allowances. Null when the card's title already says it.
 */
export function limitColumnLabel(
  pool: LimitPool,
  window: LimitPoolWindow,
  resolve: MessageResolver,
): string | null {
  const cursor =
    pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, resolve) : undefined;
  if (cursor) return cursor.label;
  if (isModelScopedWindow(window)) return window.label.split(" · ").at(-1) ?? window.label;
  const hours = window.kind === "session" ? windowHours(window) : undefined;
  if (hours !== undefined) return resolve(msg("{hours}h", { hours }));
  if (window.kind === "weekly") {
    return resolve(msg("Weekly", { $context: "heading of a usage limit that resets every week" }));
  }
  if (window.kind === "monthly") {
    return resolve(
      msg("Monthly", { $context: "heading of a usage limit that resets every month" }),
    );
  }
  return window.label;
}

function windowHours(window: LimitPoolWindow): number | undefined {
  for (const { account, window: shown } of window.members) {
    // A spent weekly clears its session's length on the member, so read what the account reported.
    const minutes = account.limits.windows.find(
      (reported) => reported.id === shown.id,
    )?.windowDurationMins;
    if (minutes) return Math.round(minutes / 60);
  }
  return undefined;
}
