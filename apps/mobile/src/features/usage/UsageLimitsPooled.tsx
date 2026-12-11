import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  limitAccountCard,
  MONTHLY_SPEND_WINDOW_ID,
  paceRemainingPercent,
  remainingPercent,
  resetCreditsForWindow,
  usageLimitDisplayPercent,
  type LimitAccountRow,
  type LimitAccountTable,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatResetsIn,
  limitCellSpokenLabel,
  limitColumnLabel,
  limitRowLabels,
} from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { Fragment, type ReactNode, use, useState } from "react";
import { Pressable, View } from "react-native";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { useNowMinuteMs } from "../../lib/clock";
import { relativeTime } from "../../lib/time";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations, useLimitsShowUsed } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { ResetCredits } from "./UsageLimitsSection";
import { LIMITS_GAP, limitsColumnCount, packLimitsColumns } from "./usageLimitsColumns";
import { limitsDriverLabel, usageProviderKind, useProviderColors } from "./usageProviders";

/** Where a bar's even-pace tick sits, kept 3 pt inside either end; null without a pace clock. */
function paceTickX(width: number, pace: number | null) {
  return pace === null || width < 6 ? null : Math.min(Math.max((width * pace) / 100, 3), width - 3);
}

/** A provider's card, and the page's other cards in its shape. */
const CARD = "gap-[10px] rounded-[20px] border-continuous bg-grouped-card px-[14px] py-[12px]";

const HEADING = "text-xs text-foreground-muted";
/** A side limit's figure: the weekly figure's line height, so both sit on one line across columns. */
const SIDE_FIGURE = "text-sm leading-[23px] font-t3-medium tabular-nums text-foreground-muted";

/**
 * Fork: one account's thin bar for one limit: the quota left (or used) in one colour, and the
 * even-pace tick across it in a gap of the card's colour. A side limit's bar is quiet, drawn at
 * reduced strength.
 */
function ThinBar({
  member,
  color,
  quiet,
  now,
  showUsed,
}: {
  readonly member: LimitPoolMember | null;
  readonly color: string;
  readonly quiet: boolean;
  readonly now: number;
  readonly showUsed: boolean;
}) {
  const [width, setWidth] = useState(0);
  const window = member?.window;
  const tickX = window
    ? paceTickX(width, usageLimitDisplayPercent(paceRemainingPercent(window, now), showUsed))
    : null;
  return (
    <View
      pointerEvents="none"
      className="h-[5px] self-stretch"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <View className="absolute inset-0 overflow-hidden rounded-full bg-subtle">
        {window ? (
          <View
            className="h-full rounded-full"
            style={{
              width: `${usageLimitDisplayPercent(remainingPercent(window), showUsed)}%`,
              backgroundColor: color,
              opacity: quiet ? 0.42 : 1,
            }}
          />
        ) : null}
      </View>
      {tickX !== null ? (
        <>
          <View
            className="absolute w-[6px] bg-grouped-card"
            style={{ left: tickX - 3, top: -1, bottom: -1 }}
          />
          <View
            className={
              quiet
                ? "absolute w-0.5 rounded-full bg-foreground-muted"
                : "absolute w-0.5 rounded-full bg-foreground"
            }
            style={{ left: tickX - 1, top: -3, bottom: -3 }}
          />
        </>
      ) : null}
    </View>
  );
}

/**
 * Fork: a hidden copy of a side column's heading and of "100%", so every side column is as wide as
 * the wider of the two at any text size and the heading line and rows line up without measuring.
 */
function SideWidth({ heading }: { readonly heading: string | null }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="h-0 items-center overflow-hidden"
    >
      {heading ? (
        <Text numberOfLines={1} className={HEADING}>
          {heading}
        </Text>
      ) : null}
      <Text numberOfLines={1} className={SIDE_FIGURE}>
        {"100%"}
      </Text>
    </View>
  );
}

/**
 * Fork: a row per account (and per allowance metered apart, such as Antigravity's Gemini models,
 * named in another colour). The lead limit stretches; the rest are quieter side columns. A
 * provider's only account shows no name, only when its lead limit resets.
 */
function ProviderLimitsCard({
  pool,
  table: { columns, rows },
  color,
  now,
  environmentIds,
}: {
  readonly pool: LimitPool;
  readonly table: LimitAccountTable;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const headings = columns.map((column) => limitColumnLabel(pool, column, m));
  const driverLabel = limitsDriverLabel(pool.driver);
  return (
    <View className={CARD}>
      <View className="flex-row items-center gap-[12px]">
        <View className="min-w-0 flex-1 flex-row items-center gap-[8px]">
          <View className="min-w-0 flex-1">
            <ProviderLimitsTitle pool={pool} />
          </View>
          {headings[0] ? (
            <Text numberOfLines={1} className={HEADING}>
              {headings[0]}
            </Text>
          ) : null}
        </View>
        {columns.slice(1).map((column, index) => {
          const heading = headings[index + 1] ?? null;
          return (
            <View key={`${column.kind}:${column.id}`} className="items-center">
              <SideWidth heading={heading} />
              <Text numberOfLines={1} className={HEADING}>
                {heading}
              </Text>
            </View>
          );
        })}
      </View>
      <View className="gap-[12px]">
        {rows.map((row) => (
          <AccountLimitRow
            key={`${row.group ?? ""}:${row.account.key}`}
            pool={pool}
            row={row}
            labels={limitRowLabels(pool, row, driverLabel, m)}
            columns={columns}
            headings={headings}
            color={normalizeProviderAccentColor(row.account.accentColor) ?? color}
            now={now}
            onOpen={(column) =>
              navigation.navigate("SettingsUsageAccount", {
                accountKey: row.account.key,
                windowId: column.id,
                windowKind: column.kind,
                environmentIds,
              })
            }
          />
        ))}
      </View>
    </View>
  );
}

function AccountLimitRow({
  pool,
  row,
  labels: { name, spoken: spokenName },
  columns,
  headings,
  color,
  now,
  onOpen,
}: {
  readonly pool: LimitPool;
  readonly row: LimitAccountRow;
  readonly labels: ReturnType<typeof limitRowLabels>;
  readonly columns: readonly LimitPoolWindow[];
  readonly headings: ReadonlyArray<string | null>;
  readonly color: string;
  readonly now: number;
  readonly onOpen: (column: LimitPoolWindow) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useLimitsShowUsed();
  return (
    <View className="flex-row gap-[12px]">
      {row.cells.map((cell, index) => {
        const column = cell?.column ?? columns[index]!;
        const heading = headings[index] ?? null;
        const lead = index === 0;
        const member = cell?.member ?? null;
        const window = member?.window ?? null;
        const percent = window
          ? usageLimitDisplayPercent(remainingPercent(window), showUsed)
          : null;
        const resetsIn = window ? formatResetsIn(window, now, m) : null;
        // A space keeps an unread limit's line as tall as a read one, so the bars stay in line.
        const figure = percent === null ? " " : `${percent}%`;
        const content = lead ? (
          <>
            <View className="flex-row items-baseline gap-[8px]">
              {name ? (
                <Text
                  numberOfLines={1}
                  className="min-w-0 shrink text-sm font-t3-medium text-foreground"
                >
                  {name}
                </Text>
              ) : null}
              {row.group ? (
                <Text
                  numberOfLines={1}
                  className="min-w-0 shrink text-sm font-t3-medium text-adaptive-blue-600-400"
                >
                  {row.group}
                </Text>
              ) : null}
              {resetsIn ? (
                <Text
                  numberOfLines={1}
                  className="min-w-0 shrink text-xs tabular-nums text-foreground-tertiary"
                >
                  {resetsIn}
                </Text>
              ) : null}
              <Text className="ml-auto text-base font-t3-bold tabular-nums text-foreground">
                {figure}
              </Text>
            </View>
            <ThinBar member={member} color={color} quiet={false} now={now} showUsed={showUsed} />
          </>
        ) : (
          <>
            <View className="items-center">
              <SideWidth heading={heading} />
              <Text className={SIDE_FIGURE}>{figure}</Text>
            </View>
            <ThinBar member={member} color={color} quiet now={now} showUsed={showUsed} />
          </>
        );
        const key = `${columns[index]!.kind}:${columns[index]!.id}`;
        const className = lead ? "min-w-0 flex-1 gap-[7px]" : "gap-[7px]";
        if (!window || percent === null) {
          return (
            <View key={key} className={className}>
              {content}
            </View>
          );
        }
        const spoken = limitCellSpokenLabel(
          { pool, column, name: spokenName, window, lead, now, showUsed },
          m,
        );
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={spoken}
            accessibilityHint={gt`Show account details`}
            onPress={() => onOpen(column)}
            className={`${className} active:opacity-60`}
          >
            {content}
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProviderLimitCard({
  pool,
  color,
  now,
  environmentIds,
}: {
  readonly pool: LimitPool;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
}) {
  const table = limitAccountCard(pool);
  if (!table) {
    return (
      <View className={CARD}>
        <ProviderLimitsTitle pool={pool} />
      </View>
    );
  }
  return (
    <ProviderLimitsCard
      pool={pool}
      table={table}
      color={color}
      now={now}
      environmentIds={environmentIds}
    />
  );
}

function ProviderLimitsTitle({ pool }: { readonly pool: LimitPool }) {
  return (
    <View className="flex-row items-center gap-[8px]">
      <ProviderIcon provider={pool.driver} size={16} />
      <Text numberOfLines={1} className="shrink text-sm font-t3-medium text-foreground">
        {limitsDriverLabel(pool.driver)}
      </Text>
    </View>
  );
}

/**
 * Fork: the desktop's Limits columns where the screen is wide enough for two: each card packed
 * under the one above it, so a short card leaves no gap beside a tall one.
 */
function LimitsColumns({
  width,
  cards,
}: {
  readonly width: number;
  readonly cards: ReadonlyArray<{ readonly key: string; readonly node: ReactNode }>;
}) {
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map());
  const count = limitsColumnCount(width);
  if (count === 1) {
    return cards.map((card) => <Fragment key={card.key}>{card.node}</Fragment>);
  }
  // Until a card is measured, it counts as tall as any other.
  const columns = packLimitsColumns(
    cards.map((card) => heights.get(card.key) ?? 1),
    count,
  );
  return (
    <View className="flex-row items-start" style={{ gap: LIMITS_GAP }}>
      {columns.map((column, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a column is a position, not an item
        <View key={index} className="min-w-0 flex-1" style={{ gap: LIMITS_GAP }}>
          {column.map((at) => {
            const { key, node } = cards[at]!;
            return (
              <View
                key={key}
                onLayout={(event) => {
                  const height = event.nativeEvent.layout.height;
                  setHeights((known) =>
                    known.get(key) === height ? known : new Map(known).set(key, height),
                  );
                }}
              >
                {node}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function UsageLimitsSection({
  now,
  width,
  failedLabels,
  selectedEnvironmentIds,
}: {
  readonly now: number;
  /** The section's width, for the desktop's columns on a wide screen. */
  readonly width: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const showUsed = useLimitsShowUsed();
  const notices = collectLimitNotices(selected, m, showUsed);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const colors = useProviderColors();
  const gt = useGT();
  return (
    <View className="gap-[12px]">
      {pools.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? showUsed
              ? gt`Select an environment to see quotas.`
              : gt`Select an environment to see limits.`
            : showUsed
              ? gt`No provider on the selected environments reports subscription quotas.`
              : gt`No provider on the selected environments reports subscription limits.`}
        </Text>
      ) : null}
      <LimitsColumns
        width={width}
        cards={[
          ...quotaSources.map((source) => ({
            key: `quota:${source.key}`,
            node: (
              <View className={CARD}>
                <Text className="text-sm font-t3-medium text-foreground">{source.label}</Text>
                {source.quotaAccounts?.map((account) => (
                  <View key={account.id} className="gap-[2px]">
                    <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
                    {account.windows.map((window) => {
                      const reset = formatResetsIn(window, now, m);
                      return (
                        <View key={window.id} className="flex-row justify-between gap-3">
                          <Text className="shrink text-sm text-foreground-muted">
                            {window.label}
                          </Text>
                          <Text className="text-sm text-foreground-muted">
                            {showUsed
                              ? gt`${{ used: usageLimitDisplayPercent(remainingPercent(window), true) }}% used`
                              : gt`${{ remaining: remainingPercent(window) }}% left`}
                            {reset ? ` · ${reset}` : ""}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            ),
          })),
          ...pools.map((pool) => ({
            key: `pool:${pool.driver}`,
            node: (
              <ProviderLimitCard
                pool={pool}
                color={colors[usageProviderKind(pool.driver) ?? "codex"]}
                now={now}
                environmentIds={
                  selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds]
                }
              />
            ),
          })),
          ...externalLinks.map((link) => ({
            key: `link:${link.driver}:${link.url}`,
            node: (
              <View className={CARD}>
                <Text className="text-sm font-t3-medium text-foreground">{link.label}</Text>
                <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
                {link.message ? (
                  <Text className="text-sm text-foreground-muted">{link.message}</Text>
                ) : null}
                <Pressable
                  accessibilityRole="link"
                  className="min-h-11 justify-center"
                  onPress={() => void tryOpenExternalUrl(link.url)}
                >
                  <Text className="text-sm font-t3-medium text-primary">
                    <T>Manage usage</T>
                  </Text>
                </Pressable>
              </View>
            ),
          })),
        ]}
      />
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-[8px] rounded-xl border border-warning-border bg-warning px-[12px] py-[10px]"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-sm font-t3-medium text-warning-foreground">
                {showUsed ? (
                  <T>
                    <Var>{failedLabels.join(", ")}</Var> could not refresh quotas. Showing the last
                    known values.
                  </T>
                ) : (
                  <T>
                    <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                    known values.
                  </T>
                )}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const limitPool = collectLimitPools(accounts, now).find(
    (candidate) => candidate.driver === account?.driver,
  );
  const pool = limitPool?.windows.find(
    (candidate) => candidate.id === windowId && candidate.kind === windowKind,
  );
  const m = useMessages();
  const cursor =
    limitPool?.driver === "cursor" ? cursorUsageWindowDetails(windowId, limitPool, m) : undefined;
  const window = pool?.members.find((member) => member.account.key === accountKey)?.window;
  const showUsed = useLimitsShowUsed();
  const spend = account?.limits.windows.find(
    (candidate) => candidate.id === MONTHLY_SPEND_WINDOW_ID,
  );
  const spentPercent = spend ? Math.round(Math.max(0, Math.min(100, spend.usedPercent))) : null;
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const credits = window ? resetCreditsForWindow(account?.limits.resetCredits, window) : undefined;
  const resetsIn = window ? formatResetsIn(window, now, m, "in") : null;
  const checkedAt = account?.limits.checkedAt;
  // checkedAt is on the server's clock, so the age is measured on it too.
  const checkedAge =
    account && checkedAt && !Number.isNaN(Date.parse(checkedAt))
      ? toServerClock(account.checkedBy, now) - Date.parse(checkedAt) < 60_000
        ? null
        : relativeTime(checkedAt, toServerClock(account.checkedBy, now), m)
      : undefined;
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            {showUsed ? (
              <T>This account is no longer reporting quotas on the selected environments.</T>
            ) : (
              <T>This account is no longer reporting limits on the selected environments.</T>
            )}
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ?? limitsDriverLabel(account.driver)}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              <View className="gap-1">
                <Text className="text-sm font-t3-medium text-foreground">
                  {cursor?.label ?? window.label}
                </Text>
                {cursor?.description ? (
                  <Text className="text-sm text-foreground-muted">{cursor.description}</Text>
                ) : null}
              </View>
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                {showUsed ? (
                  <T>
                    <Var>{usageLimitDisplayPercent(remainingPercent(window), true)}</Var>% used
                  </T>
                ) : (
                  <T>
                    <Var>{remainingPercent(window)}</Var>% left
                  </T>
                )}
              </Text>
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  <T>
                    Resets{" "}
                    <Var>
                      {new Date(window.resetsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </Var>
                  </T>
                  {resetsIn ? ` · ${resetsIn}` : ""}
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  {showUsed ? (
                    <T>
                      Even pace: <Var>{usageLimitDisplayPercent(evenPace, true)}</Var>% used by now
                    </T>
                  ) : (
                    <T>
                      Even pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  )}
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
              {checkedAge !== undefined ? (
                <Text className="text-sm text-foreground-muted">
                  {checkedAge === null
                    ? gt({ context: "when usage limits were last read" })`Updated just now`
                    : gt({
                        context: "when usage limits were last read",
                      })`Updated ${{ age: checkedAge }} ago`}
                </Text>
              ) : null}
            </View>
            {spentPercent !== null ? (
              <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Monthly extra usage spend</T>
                </Text>
                <Text className="text-xl font-t3-bold tabular-nums text-foreground">
                  <T>
                    <Var>{spentPercent}</Var>% of the limit
                  </T>
                </Text>
              </View>
            ) : null}
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && credits ? (
              <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={credits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
