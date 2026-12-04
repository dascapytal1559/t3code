import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  isModelScopedWindow,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";

/** Fork: providers whose Limits card lists each account as a row, its windows side by side. */
export const ACCOUNT_ROW_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent"]);

// The account-wide weekly leads, then each model's share of it (Fable's), then the rest.
function columnRank(window: LimitPoolWindow): number {
  if (window.kind === "weekly") return isModelScopedWindow(window) ? 1 : 0;
  if (window.kind === "session") return 2;
  return window.kind === "monthly" ? 3 : 4;
}

export interface LimitAccountRow {
  readonly account: LimitAccount;
  /** One per column; null where the account does not report that window. */
  readonly cells: ReadonlyArray<ServerProviderUsageWindow | null>;
}

/** Fork: a provider's limits as a table: a row per account, a column per window. */
export function limitAccountTable(pool: Pick<LimitPool, "accounts" | "windows">): {
  readonly columns: readonly LimitPoolWindow[];
  readonly rows: readonly LimitAccountRow[];
} {
  const columns = pool.windows
    .map((window, index) => ({ window, index }))
    .sort(
      (left, right) =>
        columnRank(left.window) - columnRank(right.window) || left.index - right.index,
    )
    .map(({ window }) => window);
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

/** Fork: a column's heading: a model's share of the weekly goes by the model's name alone. */
export function limitColumnLabel(window: Pick<LimitPoolWindow, "id" | "kind" | "label">): string {
  if (!isModelScopedWindow(window)) return window.label;
  return window.label.split(" · ").at(-1) ?? window.label;
}
