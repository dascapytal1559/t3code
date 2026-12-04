import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  isModelScopedWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  resetCreditsForWindow,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
} from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { type ReactNode, use, useId, useState } from "react";
import { Pressable, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Defs, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { refillLabel, ResetCredits, resetLabels } from "./UsageLimitsSection";
import { limitSegmentLabel } from "./usageLimitSegments";
import {
  ACCOUNT_ROW_DRIVERS,
  isAccountWeekly,
  limitAccountTable,
  limitColumnLabel,
  limitColumnSpan,
  type LimitAccountRow,
} from "./usageLimitAccountRows";
import { limitsDriverLabel, usageProviderKind, useProviderColors } from "./usageProviders";

const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return limitsDriverLabel(account.driver);
  return (
    emailInitials(account.email) || resolve(msg("Account", { $context: "fallback account name" }))
  );
}

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function accountHue(email: string) {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

// Same hashed hue as the web account chip, so an account keeps its color across clients.
function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  return (
    <View
      className="size-5 items-center justify-center rounded-full"
      style={{ backgroundColor: `hsl(${hue}, 45%, 82%)` }}
    >
      <Text className="text-[9px] font-t3-bold" style={{ color: `hsl(${hue}, 45%, 28%)` }}>
        {emailInitials(email)}
      </Text>
    </View>
  );
}

/** Where a bar's even-pace tick sits, kept 3 pt inside either end; null without a pace clock. */
function paceTickX(width: number, timeLeft: number | null) {
  return timeLeft === null || width < 6
    ? null
    : Math.min(Math.max((width * timeLeft) / 100, 3), width - 3);
}

// Same gap-and-tick as the Limits rows: two clipped copies of the segment leave a see-through gap.
function PaceGap({
  timeLeft,
  children,
}: {
  readonly timeLeft: number | null;
  readonly children: ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const tickX = paceTickX(width, timeLeft);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {tickX === null
        ? children
        : (
            [
              [0, tickX - 3],
              [tickX + 3, width],
            ] as const
          ).map(([start, end]) => (
            <View
              key={start}
              className="absolute top-0 bottom-0 overflow-hidden"
              style={{ left: start, width: end - start }}
            >
              <View className="absolute top-0 bottom-0" style={{ left: -start, width }}>
                {children}
              </View>
            </View>
          ))}
      {tickX !== null ? (
        <View
          className="absolute top-0.5 bottom-0.5 w-0.5 rounded-full bg-foreground"
          style={{ left: tickX - 1 }}
        />
      ) : null}
    </View>
  );
}

function AccountSegment({
  remaining,
  color,
  refillPercent,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly refillPercent: number;
}) {
  const patternId = useId().replace(/:/g, "");
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {size.width > 0 && size.height > 0 ? (
        // Numeric canvas dimensions clear Android SVG geometry cached before a segment resized.
        <Svg width={size.width} height={size.height} accessible={false}>
          <Defs>
            <Pattern id={patternId} width={6} height={6} patternUnits="userSpaceOnUse">
              <Path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke={color} strokeWidth={1} opacity={0.22} />
            </Pattern>
          </Defs>
          {refillPercent > 0 ? (
            <Rect
              x={`${100 - Math.min(100 - remaining, refillPercent)}%`}
              width={`${Math.min(100 - remaining, refillPercent)}%`}
              height="100%"
              fill={`url(#${patternId})`}
            />
          ) : null}
          <Rect width={`${remaining}%`} height="100%" fill={color} opacity={0.35} />
        </Svg>
      ) : null}
    </View>
  );
}

/**
 * One account's bar for one limit window: the quota left, the hatched part its reset restores and
 * the even-pace tick. The pooled rows' segments and Claude's account rows both draw it.
 */
function LimitBar({
  member,
  color,
  now,
}: {
  readonly member: LimitPoolMember;
  readonly color: string;
  readonly now: number;
}) {
  const { window } = member;
  return (
    <PaceGap timeLeft={paceRemainingPercent(window, now)}>
      <View className="absolute inset-0 rounded-md bg-subtle" />
      <View className="absolute inset-0 overflow-hidden rounded-md">
        <AccountSegment
          remaining={remainingPercent(window)}
          color={color}
          refillPercent={window.resetsAt ? member.refillPercent : 0}
        />
      </View>
    </PaceGap>
  );
}

/**
 * Fork: a bar's pace word, the one the pooled rows print beside their figure, laid on the bar on
 * the wider side of the even-pace tick so it never covers the tick it describes.
 */
function PaceWord({
  label,
  timeLeft,
}: {
  readonly label: string;
  readonly timeLeft: number | null;
}) {
  const [width, setWidth] = useState(0);
  const tickX = paceTickX(width, timeLeft);
  const [start, end] =
    tickX === null ? [0, width] : tickX >= width - tickX ? [0, tickX - 3] : [tickX + 3, width];
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {width > 0 ? (
        <View
          className="absolute top-0 bottom-0 flex-row items-center justify-center px-[3px]"
          style={{ left: start, width: end - start }}
        >
          <View className="min-w-0 shrink rounded-full bg-grouped-card/80 px-[6px] py-[1px]">
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              className="text-xs text-foreground-muted"
            >
              {label}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A provider's card, and the page's other cards in its shape. */
const CARD = "gap-[10px] rounded-[20px] border-continuous bg-grouped-card px-[14px] py-[12px]";

/**
 * One limit window of a provider: its pooled figure over one bar segment per account. Tapping a
 * segment opens that account, where its own reset time and reset credits are. A model's share of
 * the weekly, such as Fable's, is a smaller, quieter row under the account-wide weekly.
 */
function PoolWindowRow({
  pool,
  color,
  now,
  environmentIds,
  label,
  description,
  wide,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
  readonly label?: string | null;
  readonly description?: string;
  readonly wide: boolean;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [barWidth, setBarWidth] = useState(0);
  const scoped = isModelScopedWindow(pool);
  const segmentWidth = barWidth / Math.max(pool.columns.length, 1);
  const segmentLabel = limitSegmentLabel({
    width: segmentWidth,
    columns: pool.columns.length,
    scoped,
    wide,
  });
  const inlineReset = wide && segmentWidth >= 150;
  const inlineName = wide && segmentWidth >= 220;
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const openAccount = (account: LimitAccount) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId: pool.id,
      windowKind: pool.kind,
      environmentIds,
    });
  const name =
    label === null ? null : (
      <Text
        numberOfLines={1}
        className={
          scoped
            ? "shrink text-xs text-foreground-muted"
            : "shrink text-sm font-t3-medium text-foreground"
        }
      >
        {label ?? pool.label}
      </Text>
    );
  const remaining = (
    <Text className="text-xs text-foreground-muted">
      <T>
        <Text
          className={
            scoped
              ? "text-sm font-t3-medium tabular-nums text-foreground-muted"
              : wide
                ? "text-3xl font-t3-bold tabular-nums text-foreground"
                : "text-xl font-t3-bold tabular-nums text-foreground"
          }
        >
          <Var>{pool.remainingPercent}</Var>%
        </Text>{" "}
        left
      </T>
    </Text>
  );
  const pace = pool.pace ? (
    <Text numberOfLines={1} className="shrink text-xs text-foreground-tertiary">
      {m(PACE_LABEL[pool.pace])}
    </Text>
  ) : null;
  const refill = nextRefill ? (
    <Text numberOfLines={1} className="text-xs tabular-nums text-foreground-muted">
      {refillLabel(nextRefill.member.window, now, nextRefill.restoresPercent, m)}
    </Text>
  ) : null;
  const summary = wide ? (
    <View className="gap-[4px]">
      {name}
      {remaining}
      {pace}
      {refill}
    </View>
  ) : (
    <View className="flex-row items-baseline gap-[8px]">
      {name}
      {remaining}
      <View className="min-w-0 flex-1 flex-row items-baseline justify-end gap-[8px]">
        {pace}
        {refill}
      </View>
    </View>
  );
  const segmentHeight = scoped ? (wide ? "h-[24px]" : "h-[20px]") : wide ? "h-[36px]" : "h-[28px]";
  const bar = (
    <View
      className="flex-row gap-[4px]"
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
    >
      {pool.columns.map((member, index) => {
        if (!member.window)
          return <View key={member.account.key} className={`${segmentHeight} min-w-0 flex-1`} />;
        const { account, window } = member;
        const percent = remainingPercent(window);
        const credits =
          resetCreditsForWindow(account.limits.resetCredits, window)?.availableCount ?? 0;
        const reset = resetLabels(window, now, m);
        const resetsIn = reset?.full;
        const values = { index: index + 1, account: accountName(account, m), remaining: percent };
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              resetsIn && credits
                ? gt(
                    "Segment {index}, {account}, {remaining}% left, {resetsIn}, {credits, plural, one {{credits} reset credit banked} other {{credits} reset credits banked}}",
                    { ...values, resetsIn, credits },
                  )
                : resetsIn
                  ? gt("Segment {index}, {account}, {remaining}% left, {resetsIn}", {
                      ...values,
                      resetsIn,
                    })
                  : credits
                    ? gt(
                        "Segment {index}, {account}, {remaining}% left, {credits, plural, one {{credits} reset credit banked} other {{credits} reset credits banked}}",
                        { ...values, credits },
                      )
                    : gt("Segment {index}, {account}, {remaining}% left", values)
            }
            accessibilityHint={gt("Show account details")}
            onPress={() => openAccount(account)}
            className={`${segmentHeight} min-w-0 flex-1 rounded-md`}
          >
            <LimitBar
              member={member}
              color={normalizeProviderAccentColor(account.accentColor) ?? color}
              now={now}
            />
            {segmentLabel === "none" ? null : segmentLabel === "chip" ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 flex-row items-center justify-between gap-[8px] overflow-hidden rounded-md px-[8px]"
              >
                {/* A badge over the fill, so the even-pace tick never runs through the figure. */}
                <View
                  className={
                    account.email
                      ? "min-w-0 shrink flex-row items-center gap-[6px] rounded-full bg-grouped-card/80 py-[1px] pl-[1px] pr-[7px]"
                      : "min-w-0 shrink flex-row items-center gap-[6px] rounded-full bg-grouped-card/80 px-[7px] py-[1px]"
                  }
                >
                  {account.email ? <AccountChip email={account.email} /> : null}
                  {account.email && !(account.displayName && inlineName) ? null : (
                    <Text
                      numberOfLines={1}
                      className="min-w-0 shrink text-xs font-t3-medium text-foreground"
                    >
                      {accountName(account, m)}
                    </Text>
                  )}
                  <Text className="text-sm font-t3-bold tabular-nums text-foreground">
                    {percent}%
                  </Text>
                </View>
                {(inlineReset && resetsIn) || credits ? (
                  <View className="shrink-0 flex-row items-center gap-[4px] rounded bg-grouped-card/85 px-[6px] py-[2px]">
                    {inlineReset && resetsIn ? (
                      <>
                        <SymbolView
                          name="arrow.clockwise"
                          size={11}
                          tintColorClassName="accent-foreground-muted"
                        />
                        <Text className="text-xs tabular-nums text-foreground-muted">
                          {reset?.compact}
                        </Text>
                      </>
                    ) : null}
                    {credits ? (
                      <>
                        <SymbolView name="ticket" size={12} tintColorClassName="accent-icon" />
                        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                          {credits}
                        </Text>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View
                pointerEvents="none"
                className="absolute inset-0 items-center justify-center overflow-hidden rounded-md"
              >
                <View className="max-w-full rounded-full bg-grouped-card/80 px-[5px]">
                  <Text
                    numberOfLines={1}
                    className={
                      scoped
                        ? "text-[11px] tabular-nums text-foreground-muted"
                        : "text-xs font-t3-medium tabular-nums text-foreground"
                    }
                  >
                    {segmentLabel === "percent" ? `${percent}%` : index + 1}
                  </Text>
                </View>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
  if (wide) {
    return (
      <View className="gap-[6px]">
        <View className="flex-row items-center gap-[24px]">
          <View className="w-44">{summary}</View>
          <View className="min-w-0 flex-1">{bar}</View>
        </View>
        {description ? <Text className="text-xs text-foreground-muted">{description}</Text> : null}
      </View>
    );
  }
  return (
    <View className={scoped ? "gap-[4px]" : "gap-[6px]"}>
      {summary}
      {bar}
      {description ? <Text className="text-xs text-foreground-muted">{description}</Text> : null}
    </View>
  );
}

/**
 * Fork: a provider's accounts as rows of two lines: equal figure columns (account, weekly, each
 * model's share such as Fable's, session) over bars split 6, 3 and 3 of 12. The bars are the pooled
 * rows' `LimitBar`; the weekly's also says its pace. Headings sit on the card's title line.
 */
function AccountLimitRows({
  pool,
  title,
  color,
  now,
  environmentIds,
}: {
  readonly pool: LimitPool;
  readonly title: ReactNode;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const { columns, rows } = limitAccountTable(pool);
  const label = (account: LimitAccount) =>
    account.accountNumber === null
      ? accountName(account, m)
      : gt("Account {number}", { number: account.accountNumber });
  if (columns.length === 0) return title;
  return (
    <>
      <View className="flex-row items-center gap-[8px]">
        {columns.map((column, index) => (
          <View
            key={`${column.kind}:${column.id}`}
            className="min-w-0 flex-row items-center gap-[8px]"
            style={{ flex: limitColumnSpan(column) }}
          >
            {index === 0 ? <View className="min-w-0 flex-1">{title}</View> : null}
            <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground-muted">
              {limitColumnLabel(column)}
            </Text>
          </View>
        ))}
      </View>
      <View className="gap-[12px]">
        {rows.map((row) => (
          <AccountLimitRow
            key={row.account.key}
            row={row}
            label={label(row.account)}
            columns={columns}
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
    </>
  );
}

function AccountLimitRow({
  row,
  label,
  columns,
  color,
  now,
  onOpen,
}: {
  readonly row: LimitAccountRow;
  readonly label: string;
  readonly columns: readonly LimitPoolWindow[];
  readonly color: string;
  readonly now: number;
  readonly onOpen: (column: LimitPoolWindow) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [lead] = row.cells;
  const leadReset = lead ? resetLabels(lead.window, now, m) : null;
  return (
    <View className="flex-row gap-[8px]">
      {row.cells.map((member, index) => {
        const column = columns[index]!;
        const window = member?.window ?? null;
        const percent = window ? remainingPercent(window) : null;
        const reset = window ? resetLabels(window, now, m) : null;
        // A model's share usually resets with the weekly, so it repeats only a reset of its own.
        const shownReset = index === 0 || reset?.compact !== leadReset?.compact ? reset : null;
        const pace = window && isAccountWeekly(column) ? paceOf(window, now) : null;
        const paceLabel = pace ? m(PACE_LABEL[pace]) : null;
        const timeLeft = window ? paceRemainingPercent(window, now) : null;
        const content = (
          <>
            <View className="flex-row items-baseline gap-[8px]">
              {index === 0 ? (
                <Text
                  numberOfLines={1}
                  className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                >
                  {label}
                </Text>
              ) : null}
              <View className="min-w-0 flex-1 flex-row items-baseline gap-[4px]">
                {percent === null ? (
                  // No reading: an empty track under a figure-high gap keeps the bars in line.
                  <View className="h-[24px]" />
                ) : (
                  <Text className="text-base font-t3-bold tabular-nums text-foreground">
                    {percent}%
                  </Text>
                )}
                {shownReset ? (
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                    className="min-w-0 shrink text-xs tabular-nums text-foreground-tertiary"
                  >
                    {shownReset.compact}
                  </Text>
                ) : null}
              </View>
            </View>
            <View className={ACCOUNT_BAR}>
              {member ? (
                <LimitBar member={member} color={color} now={now} />
              ) : (
                <View className="absolute inset-0 rounded-md bg-subtle" />
              )}
              {paceLabel ? <PaceWord label={paceLabel} timeLeft={timeLeft} /> : null}
            </View>
          </>
        );
        const key = `${column.kind}:${column.id}`;
        const flex = { flex: limitColumnSpan(column) };
        if (!window || percent === null) {
          return (
            <View key={key} className="min-w-0 gap-[5px]" style={flex}>
              {content}
            </View>
          );
        }
        const values = { account: label, window: limitColumnLabel(column), remaining: percent };
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={
              reset && paceLabel
                ? gt("{account}, {window}: {remaining}% left, {pace}, {resetsIn}", {
                    ...values,
                    pace: paceLabel,
                    resetsIn: reset.full,
                  })
                : reset
                  ? gt("{account}, {window}: {remaining}% left, {resetsIn}", {
                      ...values,
                      resetsIn: reset.full,
                    })
                  : paceLabel
                    ? gt("{account}, {window}: {remaining}% left, {pace}", {
                        ...values,
                        pace: paceLabel,
                      })
                    : gt("{account}, {window}: {remaining}% left", values)
            }
            accessibilityHint={gt("Show account details")}
            onPress={() => onOpen(column)}
            className="min-w-0 gap-[5px] active:opacity-60"
            style={flex}
          >
            {content}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Claude's account bars, the height of the pooled rows' segments on a phone. */
const ACCOUNT_BAR = "h-[28px] rounded-md";

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  wide = false,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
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
  const notices = collectLimitNotices(selected, m);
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
            ? gt("Select an environment to see limits.")
            : gt("No provider on the selected environments reports subscription limits.")}
        </Text>
      ) : null}
      {quotaSources.map((source) => (
        <View key={source.key} className={CARD}>
          <Text className="text-sm font-t3-medium text-foreground">{source.label}</Text>
          {source.quotaAccounts?.map((account) => (
            <View key={account.id} className="gap-[2px]">
              <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
              {account.windows.map((window) => {
                const reset = resetLabels(window, now, m);
                return (
                  <View key={window.id} className="flex-row justify-between gap-3">
                    <Text className="shrink text-sm text-foreground-muted">{window.label}</Text>
                    <Text className="text-sm text-foreground-muted">
                      {gt("{remaining}% left", { remaining: remainingPercent(window) })}
                      {reset ? ` · ${reset.compact}` : ""}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ))}
      {pools.map((pool) => {
        const windows = displayLimitWindows(pool);
        const title = (
          <View className="flex-row items-center gap-[8px]">
            <ProviderIcon provider={pool.driver} size={16} />
            <Text numberOfLines={1} className="shrink text-sm font-t3-medium text-foreground">
              {limitsDriverLabel(pool.driver)}
            </Text>
          </View>
        );
        return (
          <View key={pool.driver} className={CARD}>
            {ACCOUNT_ROW_DRIVERS.has(pool.driver) ? (
              <AccountLimitRows
                pool={pool}
                title={title}
                color={colors[usageProviderKind(pool.driver) ?? "codex"]}
                now={now}
                environmentIds={
                  selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds]
                }
              />
            ) : (
              <>
                {title}
                {windows.map((window) => {
                  const details =
                    pool.driver === "cursor"
                      ? cursorUsageWindowDetails(window.id, pool, m)
                      : undefined;
                  return (
                    <PoolWindowRow
                      key={`${window.kind}:${window.id}`}
                      pool={window}
                      color={colors[usageProviderKind(pool.driver) ?? "codex"]}
                      now={now}
                      environmentIds={
                        selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds]
                      }
                      label={details?.label}
                      description={details?.description}
                      wide={wide}
                    />
                  );
                })}
              </>
            )}
          </View>
        );
      })}
      {externalLinks.map((link) => (
        <View key={link.url} className={CARD}>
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
      ))}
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
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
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
  const pool = collectLimitPools(accounts, now)
    .find((candidate) => candidate.driver === account?.driver)
    ?.windows.find((candidate) => candidate.id === windowId && candidate.kind === windowKind);
  const window = pool?.members.find((member) => member.account.key === accountKey)?.window;
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const credits = window ? resetCreditsForWindow(account?.limits.resetCredits, window) : undefined;
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  return (
    <SettingsScreen title={gt("Account", { $context: "screen title" })}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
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
                  accessibilityLabel={
                    revealed ? gt("Hide account email") : gt("Reveal account email")
                  }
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
              <Text className="text-sm font-t3-medium text-foreground">{window.label}</Text>
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                <T>
                  <Var>{remainingPercent(window)}</Var>% left
                </T>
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
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Even pace: <Var>{evenPace}</Var>% left by now
                  </T>
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
            </View>
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt("Signed in", {
                      $context: "heading for environments signed in to the account",
                    })
                  : gt("Source", { $context: "heading for where account limits come from" })}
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
