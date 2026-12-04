import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  isModelScopedWindow,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";

/** Fork: providers whose Limits card lists each account as a row of its weekly limits. */
export const ACCOUNT_ROW_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent"]);

export interface LimitAccountRow {
  readonly account: LimitAccount;
  /** One per column; null where the account does not report that window. */
  readonly cells: ReadonlyArray<ServerProviderUsageWindow | null>;
}

/**
 * Fork: a provider's weekly limits as a table: a row per account, a column per window. The
 * account-wide weekly leads, then each model's share of it (Fable's); the session and the monthly
 * spend stay off the row.
 */
export function limitAccountTable(pool: Pick<LimitPool, "accounts" | "windows">): {
  readonly columns: readonly LimitPoolWindow[];
  readonly rows: readonly LimitAccountRow[];
} {
  const weekly = pool.windows.filter((window) => window.kind === "weekly");
  const columns = [
    ...weekly.filter((window) => !isModelScopedWindow(window)),
    ...weekly.filter(isModelScopedWindow),
  ];
  return {
    columns,
    rows: pool.accounts.map((account) => ({
      account,
      cells: columns.map(
        (column) =>
          column.columns.find((member) => member.account.key === account.key)?.window ?? null,
      ),
    })),
  };
}

/** Fork: a column's share of the row's bar line: the weekly 8 parts, a model's share 4. */
export function limitColumnSpan(window: Pick<LimitPoolWindow, "id" | "kind">): number {
  return isModelScopedWindow(window) ? 4 : 8;
}

/** Fork: a column's heading: a model's share of the weekly goes by the model's name alone. */
export function limitColumnLabel(window: Pick<LimitPoolWindow, "id" | "kind" | "label">): string {
  if (!isModelScopedWindow(window)) return window.label;
  return window.label.split(" · ").at(-1) ?? window.label;
}
