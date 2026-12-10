import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPoolWindow,
  type LimitPresentations,
  meteringGroup,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";

import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { useLimitsShowUsed } from "../../state/presentation";
import { useTodayUsageTokens } from "../../state/usage";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { useSidebar } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { onClientClock } from "../usage/LimitsUpdated";
import { barColor, useLimitPresentations, usePaceMark } from "../usage/UsageLimits";
import { saveUsagePageMetric, useUsageHiddenProviders } from "../usage/usagePagePreferences";
import { limitsDriverLabel } from "../usage/usageProviders";

interface UsageRow {
  readonly account: LimitAccount;
  readonly providerLabel: string;
  readonly name: string;
  readonly window: ServerProviderUsageWindow;
  /** The share left, or used with "Show quota as used" on. */
  readonly percent: number;
  /** Where the pace tick sits: the share of the window left, or gone when counting up. */
  readonly pace: number | null;
}

/**
 * Fork: Antigravity's bar follows its Gemini models allowance; the captain uses Claude and GPT
 * models directly, not through Antigravity. The Limits page still lists every allowance.
 */
function minimapWindows(windows: readonly LimitPoolWindow[]): readonly LimitPoolWindow[] {
  const gemini = windows.filter((window) => /gemini/i.test(meteringGroup(window) ?? ""));
  return gemini.length > 0 ? gemini : windows;
}

/**
 * One row per account the Limits view shows, in its order: the account's own weekly window, or its
 * first one without a weekly. Accounts reset on their own clocks.
 */
function usageRows(
  presentations: LimitPresentations,
  now: number,
  showUsed: boolean,
): readonly UsageRow[] {
  return collectLimitPools(collectLimitAccounts(presentations), now).flatMap((pool) => {
    const providerLabel = limitsDriverLabel(pool.driver);
    return pool.accounts.flatMap((account) => {
      // A pool of one applies the page's per-driver window filtering and ordering to this account.
      const own = collectLimitPools([account], now)[0];
      const windows = own ? minimapWindows(displayLimitWindows(own)) : [];
      const window = (windows.find((entry) => entry.kind === "weekly") ?? windows[0])?.members[0]
        ?.window;
      if (!window) return [];
      return [
        {
          account,
          providerLabel,
          name: account.displayName ?? providerLabel,
          window,
          percent: usageLimitDisplayPercent(remainingPercent(window), showUsed),
          pace: usageLimitDisplayPercent(paceRemainingPercent(window, now), showUsed),
        },
      ];
    });
  });
}

function rowSummary(row: UsageRow, showUsed: boolean, gt: ReturnType<typeof useGT>): string {
  if (showUsed) {
    return row.pace === null
      ? gt`${{ name: row.name }} ${{ used: row.percent }}% used`
      : gt`${{ name: row.name }} ${{ used: row.percent }}% used, ${{ elapsed: row.pace }}% of the window elapsed`;
  }
  return row.pace === null
    ? gt`${{ name: row.name }} ${{ remaining: row.percent }}% left`
    : gt`${{ name: row.name }} ${{ remaining: row.percent }}% left, ${{ timeLeft: row.pace }}% of the window left`;
}

function rowColor(row: UsageRow): string {
  return normalizeProviderAccentColor(row.account.accentColor) ?? barColor(row.account.driver);
}

export function SidebarUsageMini() {
  const hiddenProviders = useUsageHiddenProviders();
  const presentations = useLimitPresentations(null, hiddenProviders);
  const todayTokens = useTodayUsageTokens(hiddenProviders);
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const gt = useGT();
  const now = useNowMinuteMs();
  const showUsed = useLimitsShowUsed();
  const rows = usageRows(presentations, now, showUsed);
  if (rows.length === 0 && todayTokens === null) return null;
  const today =
    todayTokens === null ? null : gt`${{ tokens: formatTokens(todayTokens) }} tokens today`;

  const openUsage = () => {
    if (isMobile) setOpenMobile(false);
    saveUsagePageMetric("limits");
    void navigate({ to: "/usage" });
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-sidebar-usage
            aria-label={gt`Usage: ${{
              summary: [today, ...rows.map((row) => rowSummary(row, showUsed, gt))]
                .filter(Boolean)
                .join(", "),
            }}`}
            onClick={openUsage}
            className="flex w-full cursor-pointer flex-col gap-1.5 rounded-md px-2.5 py-1.5 outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        {today === null ? null : (
          <span
            data-usage-today
            className="text-center text-2xs text-sidebar-muted-foreground tabular-nums"
          >
            {today}
          </span>
        )}
        {rows.map((row) => (
          <span key={row.account.key} className="flex items-center gap-2">
            <ProviderInstanceIcon
              driverKind={row.account.driver}
              displayName={row.providerLabel}
              indicatorBackground="var(--sidebar)"
              className="size-3.5"
              iconClassName="size-3.5 text-sidebar-muted-foreground"
            />
            <UsageBar row={row} />
            <span className="w-8 shrink-0 text-right text-2xs text-sidebar-muted-foreground tabular-nums">
              {row.percent}%
            </span>
          </span>
        ))}
      </TooltipTrigger>
      <TooltipPopup side="top" align="start">
        <UsageTooltip today={today} rows={rows} now={now} showUsed={showUsed} />
      </TooltipPopup>
    </Tooltip>
  );
}

/** The tick marks where the bar would be if usage kept pace with the window, as on the Usage page. */
function UsageBar({ row }: { readonly row: UsageRow }) {
  const [barRef, paceMark] = usePaceMark(row.pace);
  return (
    <span ref={barRef} data-usage-segment className="relative h-1.5 min-w-0 flex-1">
      <span
        className="absolute inset-0 overflow-hidden rounded-full bg-foreground/8"
        style={paceMark?.gap}
      >
        {row.percent > 0 ? (
          <span
            className="absolute inset-y-0 left-0 rounded-full opacity-60"
            style={{ width: `${row.percent}%`, backgroundColor: rowColor(row) }}
          />
        ) : null}
      </span>
      {paceMark ? (
        <span
          aria-hidden
          data-usage-pace
          className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/70"
          style={paceMark.tick}
        />
      ) : null}
    </span>
  );
}

function UsageTooltip({
  today,
  rows,
  now,
  showUsed,
}: {
  readonly today: string | null;
  readonly rows: readonly UsageRow[];
  readonly now: number;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex flex-col gap-2 text-xs">
      {today === null ? null : <span className="text-foreground tabular-nums">{today}</span>}
      {rows.map((row) => {
        const age = formatRelativeTimeLabel(
          onClientClock(row.account.limits.checkedAt, row.account.checkedBy),
          now,
          m,
        );
        const details = [formatResetsIn(row.window, now, m), age && gt`updated ${{ age }}`].filter(
          Boolean,
        );
        return (
          <div key={row.account.key} className="flex flex-col gap-0.5">
            <span className="text-foreground">
              {showUsed
                ? row.pace === null
                  ? gt`${{ name: row.name }} · ${{ window: row.window.label }} · ${{ used: row.percent }}% used`
                  : gt`${{ name: row.name }} · ${{ window: row.window.label }} · ${{ used: row.percent }}% used · ${{ elapsed: row.pace }}% of the window elapsed`
                : row.pace === null
                  ? gt`${{ name: row.name }} · ${{ window: row.window.label }} · ${{ remaining: row.percent }}% left`
                  : gt`${{ name: row.name }} · ${{ window: row.window.label }} · ${{ remaining: row.percent }}% left · ${{ timeLeft: row.pace }}% of the window left`}
            </span>
            <span className="text-muted-foreground tabular-nums">{details.join(" · ")}</span>
          </div>
        );
      })}
      {rows.some((row) => row.pace !== null) ? (
        <span className="text-muted-foreground">
          <T>The line is where even spending would be.</T>
        </span>
      ) : null}
      <span className="text-muted-foreground">
        <T>Click to open Usage</T>
      </span>
    </div>
  );
}
