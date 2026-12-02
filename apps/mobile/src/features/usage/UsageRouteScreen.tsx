import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ChatGptUsageSummary } from "./ChatGptUsageSummary";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import {
  EnvironmentId,
  USAGE_CONTRACT_VERSION,
  type UsageProviderKind,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { type RouteProp, useIsFocused, useRoute } from "@react-navigation/native";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageProgress,
} from "@t3tools/client-runtime/state/usage-progress";
import type { SelectedUsage } from "@t3tools/client-runtime/state/usage";
import {
  breakdownTitle,
  chartBands,
  deviceBox,
  processBox,
  providerBox,
  shownBreakdowns,
  speedBox,
  typeBox,
  workBox,
  type BoxModel,
  type UsageBreakdown,
} from "@t3tools/client-runtime/usage-breakdowns";
import {
  USAGE_PERIODS,
  usageChartTitle,
  type UsagePeriodDays,
} from "@t3tools/client-runtime/usage-periods";
import { isCompatibleUsageContractVersion } from "@t3tools/shared/usageMerge";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatCacheReadShare,
  formatPercent,
  formatTokens,
  formatUsd,
  formatUsdShort,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { formatUsageContractMismatch, usageSourceMessages } from "@t3tools/shared/usageFormatCopy";
import { msg, T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import { use, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useReduceMotionEnabled } from "../../lib/appState";
import { AppText as Text } from "../../components/ui/AppText";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { usageAxisDayLabel, usageAxisHourLabel } from "./usageAxisLabels";
import { UsageAccessCard, type UsageAccessPrompt } from "./UsageAccessCard";
import { UsageBreakdownBox, type BoxRowExtras } from "./UsageBreakdownBox";
import { UsageDailyChart } from "./UsageDailyChart";
import { toggleUsageEnvironment } from "./usageEnvironmentSelection";
import { useRefreshLimits } from "./UsageLimitsSection";
import { UsageLimitsSection } from "./UsageLimitsPooled";
import type { UsageChartMetric, UsageChartSeries } from "./usageChartData";
import {
  PROVIDER_LABEL,
  PROVIDER_ORDER,
  useProviderColors,
  usageProviderDriver,
  useUsageSplitPaint,
} from "./usageProviders";

type UsageView = UsageChartMetric | "limits";
const VIEW_OPTIONS = [
  { value: "cost", label: msg("Cost", { $context: "usage view tab" }) },
  { value: "tokens", label: msg("Tokens", { $context: "usage view tab" }) },
  { value: "limits", label: msg("Limits", { $context: "usage view tab, subscription limits" }) },
] as const satisfies readonly { value: UsageView; label: string }[];

// The desktop's periods, with labels short enough for six segments across a phone.
const PERIOD_LABELS = {
  1: {
    label: msg("24h", { $context: "short label for the past 24 hours" }),
    accessibilityLabel: msg("Past 24 hours"),
  },
  7: {
    label: msg("7d", { $context: "short label for the past 7 days" }),
    accessibilityLabel: msg("Past 7 days"),
  },
  30: {
    label: msg("30d", { $context: "short label for the past 30 days" }),
    accessibilityLabel: msg("Past 30 days"),
  },
  90: {
    label: msg("90d", { $context: "short label for the past 90 days" }),
    accessibilityLabel: msg("Past 90 days"),
  },
  180: {
    label: msg("6m", { $context: "short label for the past 6 months" }),
    accessibilityLabel: msg("Past 6 months"),
  },
  365: {
    label: msg("12m", { $context: "short label for the past 12 months" }),
    accessibilityLabel: msg("Past 12 months"),
  },
} as const satisfies Record<UsagePeriodDays, { label: string; accessibilityLabel: string }>;

const CHART_HEIGHT = 180;
const WIDE_CHART_HEIGHT = 260;
// Below this the page keeps the phone's single column.
const WIDE_WIDTH = 600;
const MAX_CONTENT_WIDTH = 1080;
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];

export function UsageRouteScreen(props: { readonly workspace?: boolean }) {
  const route = useRoute<RouteProp<{ Usage: { tab?: string } | undefined }, "Usage">>();
  return <UsageScreen workspace={props.workspace} tabParam={route.params?.tab} />;
}

function UsageScreen(props: {
  readonly workspace?: boolean;
  readonly tabParam: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const viewOptions = VIEW_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const windowOptions = USAGE_PERIODS.map((period) => ({
    value: period.days,
    label: m(PERIOD_LABELS[period.days].label),
    accessibilityLabel: m(PERIOD_LABELS[period.days].accessibilityLabel),
  }));
  const insets = useSafeAreaInsets();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const [selection, setSelection] = useState(() => ({
    params: props.tabParam,
    view: (props.tabParam === "usage" ? "cost" : "limits") as UsageView,
  }));
  if (selection.params !== props.tabParam) {
    setSelection({
      params: props.tabParam,
      view: props.tabParam === "usage" ? "cost" : "limits",
    });
  }
  const { view } = selection;
  const setView = (view: UsageView) => setSelection({ params: props.tabParam, view });
  const [breakdown, setBreakdown] = useState<UsageBreakdown>("provider");
  const [openParents, setOpenParents] = useState<
    Readonly<Partial<Record<UsageBreakdown, ReadonlySet<string>>>>
  >({});
  const [hiddenProviders, setHiddenProviders] = useState<ReadonlySet<UsageProviderKind>>(
    () => new Set(),
  );
  const [measuredWidth, setWidth] = useState(0);
  // A workspace pane knows its width in the render that resizes it; measuring lags a frame.
  const width = useWorkspaceSettledContentWidth() ?? measuredWidth;
  const wide = width >= WIDE_WIDTH;
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: 30,
    window: makeWindow(30),
  }));
  const { days: windowDays, window } = windowSelection;
  const isPast24Hours = windowDays === 1;
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const { merged, environments, selectedEnvironments, isPending, refresh } = useUsage(
    window,
    selectedEnvironmentIds,
    !headerOnly,
    hiddenProviders,
  );
  const isFocused = useIsFocused();
  const limits = useRefreshLimits(
    selectedEnvironmentIds,
    isFocused && view === "limits" && !headerOnly,
  );
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap(
      (environment) =>
        environment.summary?.sources.filter(
          (source) => !hiddenProviders.has(source.fingerprint.provider),
        ) ?? [],
    ),
  );
  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );
  const accessPrompts: UsageAccessPrompt[] = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      ...request,
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
    })),
  );

  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const refreshingRef = useRef(false);
  const showingLimits = view === "limits";
  const metric: UsageChartMetric = view === "tokens" ? "tokens" : "cost";
  const progress = usageProgress(
    selectedEnvironments,
    {
      refreshing: refreshingUsage,
      providerLabel,
    },
    m,
  );
  const selectWindow = (days: number) => {
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, isPast24Hours ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    refreshingRef.current = true;
    setRefreshingUsage(true);
    void refresh(nextWindow).finally(() => {
      refreshingRef.current = false;
      setRefreshingUsage(false);
    });
  };

  const showEnvironmentFilter = environments.length > 0 || selectedEnvironmentIds !== null;
  const environmentMenu = {
    title: gt("Filter usage environments"),
    icon:
      selectedEnvironmentIds === null
        ? ("line.3.horizontal.decrease" as const)
        : ("line.3.horizontal.decrease.circle.fill" as const),
    items: [
      {
        id: "all",
        title: gt("All environments"),
        selected: selectedEnvironmentIds === null,
        onPress: () => setSelectedEnvironmentIds(null),
      },
      ...environments.map((environment) => ({
        id: `environment:${environment.environmentId}`,
        title: environment.label,
        subtitle: usageEnvironmentStatus(environment, refreshingUsage, m),
        selected:
          selectedEnvironmentIds === null || selectedEnvironmentIds.has(environment.environmentId),
        onPress: () =>
          setSelectedEnvironmentIds((selected) =>
            toggleUsageEnvironment(selected, environments, environment.environmentId),
          ),
      })),
    ],
  };

  return (
    <SettingsScreen
      title={gt("Usage", { $context: "screen title" })}
      menus={showEnvironmentFilter ? [environmentMenu] : undefined}
      workspaceRoot={props.workspace}
    >
      {headerOnly ? null : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          refreshControl={
            showingLimits || canReadDiagnostics ? (
              <RefreshControl
                refreshing={showingLimits ? limits.refreshing : refreshingUsage}
                onRefresh={showingLimits ? () => void limits.refresh() : refreshWindow}
              />
            ) : undefined
          }
        >
          <View className="w-full gap-6 self-center" style={{ maxWidth: MAX_CONTENT_WIDTH }}>
            {wide ? (
              <View className="flex-row items-center gap-3">
                {showingLimits ? (
                  <View className="flex-1" />
                ) : (
                  <SegmentedControl
                    options={windowOptions}
                    selected={windowDays}
                    onSelect={selectWindow}
                    size="compact"
                    className="flex-1"
                  />
                )}
                <SegmentedControl
                  options={viewOptions}
                  selected={view}
                  onSelect={setView}
                  size="compact"
                  role="tab"
                  className="flex-1"
                />
              </View>
            ) : (
              <SegmentedControl
                options={viewOptions}
                selected={view}
                onSelect={setView}
                role="tab"
              />
            )}
            <Animated.View
              key={showingLimits ? "limits" : "usage"}
              entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
              className="gap-6"
            >
              {accessPrompts.length > 0 ? (
                <UsageAccessCard prompts={accessPrompts} />
              ) : showingLimits ? (
                <UsageLimitsSection
                  now={limits.now}
                  failedLabels={limits.failedLabels}
                  selectedEnvironmentIds={selectedEnvironmentIds}
                  wide={wide}
                />
              ) : (
                <>
                  {wide ? null : (
                    <SegmentedControl
                      options={windowOptions}
                      selected={windowDays}
                      onSelect={selectWindow}
                      size="compact"
                    />
                  )}
                  {merged.duplicateSources.length > 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      <T>
                        Counted once across environments sharing a transcript directory:{" "}
                        <Var>{merged.duplicateSources.join(", ")}</Var>
                      </T>
                    </Text>
                  ) : null}
                  {isPending ? (
                    <Text className="py-16 text-center text-base text-foreground-muted">
                      <T>Scanning provider transcripts…</T>
                    </Text>
                  ) : selectedEnvironments.length === 0 ? (
                    <Text className="py-16 text-center text-base text-foreground-muted">
                      {environments.length === 0
                        ? gt("Connect an environment to see usage.")
                        : gt("Select an environment to see usage.")}
                    </Text>
                  ) : !canReadDiagnostics ? (
                    <View className="gap-2 py-16">
                      {selectedEnvironments.map((environment) => (
                        <Text
                          key={environment.environmentId}
                          className="text-center text-base text-foreground-muted"
                        >
                          {selectedEnvironments.length > 1 ? `${environment.label}: ` : null}
                          {environment.error}
                        </Text>
                      ))}
                    </View>
                  ) : (
                    <>
                      {sourceMessages.map((message) => (
                        <Text key={message} className="text-sm text-foreground-muted">
                          {message}
                        </Text>
                      ))}
                      <UsageUpdating dimmed={progress.dimmed} label={progress.label}>
                        <UsageOverview
                          merged={merged}
                          metric={metric}
                          hourly={isPast24Hours}
                          window={window}
                          wide={wide}
                          breakdown={breakdown}
                          onBreakdownChange={setBreakdown}
                          openParents={openParents}
                          onToggleParent={(kind, group) =>
                            setOpenParents((current) => {
                              const open = new Set(current[kind]);
                              if (open.has(group)) open.delete(group);
                              else open.add(group);
                              return { ...current, [kind]: open };
                            })
                          }
                          hiddenProviders={hiddenProviders}
                          onToggleProvider={(provider) =>
                            setHiddenProviders((current) => {
                              const next = new Set(current);
                              if (next.has(provider)) next.delete(provider);
                              else next.add(provider);
                              return next;
                            })
                          }
                          chatGpt={
                            hiddenProviders.has("codex") ? null : (
                              <ChatGptUsageSummary
                                selectedEnvironmentIds={selectedEnvironmentIds}
                              />
                            )
                          }
                        />
                      </UsageUpdating>
                    </>
                  )}
                </>
              )}
            </Animated.View>
          </View>
        </ScrollView>
      )}
    </SettingsScreen>
  );
}

/**
 * The desktop's overview, laid out for a phone: the total, the chart, then the breakdown boxes.
 * The open box is how the chart splits its bars; the others fold to a titled colour bar.
 */
function UsageOverview({
  merged,
  metric,
  hourly,
  window,
  wide,
  breakdown,
  onBreakdownChange,
  openParents,
  onToggleParent,
  hiddenProviders,
  onToggleProvider,
  chatGpt,
}: {
  readonly merged: SelectedUsage;
  readonly metric: UsageChartMetric;
  readonly hourly: boolean;
  readonly window: UsageSummaryInput;
  readonly wide: boolean;
  readonly breakdown: UsageBreakdown;
  readonly onBreakdownChange: (breakdown: UsageBreakdown) => void;
  readonly openParents: Readonly<Partial<Record<UsageBreakdown, ReadonlySet<string>>>>;
  readonly onToggleParent: (kind: UsageBreakdown, group: string) => void;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly onToggleProvider: (provider: UsageProviderKind) => void;
  readonly chatGpt: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const paint = useUsageSplitPaint();
  const providerColors = useProviderColors();
  const format =
    metric === "tokens" ? formatTokens : (value: number) => formatUsdShort(value, locale);
  const valueOf = (totals: { readonly costUsd: number; readonly totalTokens: number }) =>
    metric === "cost" ? totals.costUsd : totals.totalTokens;

  const days = enumerateDays(window.sinceDay, window.untilDay);
  const periods =
    hourly && window.sinceTime !== undefined && window.untilTime !== undefined
      ? enumerateHourStarts(window.sinceTime, window.untilTime)
      : days;
  const periodTotals = new Map(
    (hourly ? merged.hourly : merged.daily).map((entry) => [
      "hourStart" in entry ? entry.hourStart : entry.day,
      entry,
    ]),
  );

  // A muted provider keeps its row, ranked by what it would have added, so muting it does not move it.
  const providerRows = PROVIDER_ORDER.flatMap((provider) => {
    const totals = (
      hiddenProviders.has(provider) ? merged.excludedProviders : merged.providers
    ).find((entry) => entry.provider === provider);
    return totals === undefined || (totals.totalTokens <= 0 && totals.costUsd <= 0)
      ? []
      : [
          {
            provider,
            label: PROVIDER_LABEL[provider],
            color: providerColors[provider],
            totalTokens: totals.totalTokens,
            costUsd: totals.costUsd,
          },
        ];
  }).sort((a, b) => valueOf(b) - valueOf(a));
  const models: Record<UsageBreakdown, BoxModel> = {
    provider: providerBox(providerRows, (period, key, by) => {
      const entry = periodTotals.get(period)?.byProvider.get(key as UsageProviderKind);
      return entry === undefined ? 0 : by === "cost" ? entry.costUsd : entry.totalTokens;
    }),
    device: deviceBox(merged, metric, hourly, paint),
    process: processBox(merged, metric, hourly, paint),
    work: workBox(merged, metric, hourly, paint),
    type: typeBox(merged, metric, hourly, paint),
    speed: speedBox(merged, hourly, paint),
  };
  const kinds = shownBreakdowns(metric, merged.speedCost.fast + merged.speedCost.ultrafast);
  // A breakdown this view does not show, such as speed in the token view, leaves the chart by provider.
  const split = kinds.includes(breakdown) ? breakdown : "provider";
  const openSetOf = (kind: UsageBreakdown): ReadonlySet<string> => openParents[kind] ?? new Set();
  // The chart stacks bottom first; the card lists its first band on top.
  const series: readonly UsageChartSeries[] = chartBands(models[split], openSetOf(split))
    .filter((band) => split !== "provider" || !hiddenProviders.has(band.key as UsageProviderKind))
    .map((band) => ({ key: band.key, color: band.color }))
    .reverse();
  const providerExtras: Record<string, BoxRowExtras> = Object.fromEntries(
    providerRows.map(({ provider }) => [
      provider,
      {
        icon: <ProviderIcon provider={usageProviderDriver(provider)} size={14} />,
        excluded: hiddenProviders.has(provider),
        onToggle: () => onToggleProvider(provider),
      },
    ]),
  );
  const total = valueOf(merged);
  const cacheReadShare = formatCacheReadShare(merged);

  const summary = (
    <View className="gap-1">
      <View className="flex-row flex-wrap items-baseline gap-x-2">
        <Text className="text-4xl font-t3-bold tabular-nums text-foreground">{format(total)}</Text>
        {metric === "cost" ? (
          <Text className="text-sm text-foreground-muted">{gt("API estimate")}</Text>
        ) : cacheReadShare !== null ? (
          <Text className="text-sm tabular-nums text-foreground-muted">
            {gt("{share} cache reads", { share: cacheReadShare })}
          </Text>
        ) : null}
      </View>
      <Text className="text-sm tabular-nums text-foreground-muted">
        {metric === "cost"
          ? gt(
              "{count, plural, one {{sessions} session · {tokens} tokens} other {{sessions} sessions · {tokens} tokens}}",
              {
                count: merged.sessions,
                sessions: formatCount(merged.sessions, locale),
                tokens: formatTokens(merged.totalTokens),
              },
            )
          : gt("{count, plural, one {{formatted} session} other {{formatted} sessions}}", {
              count: merged.sessions,
              formatted: formatCount(merged.sessions, locale),
            })}
      </Text>
      {metric === "cost" && merged.costQuality.unpricedShare > 0 ? (
        <Text className="text-xs text-foreground-tertiary">
          <T>
            API estimate excludes <Var>{formatPercent(merged.costQuality.unpricedShare)}</Var>{" "}
            unpriced records.
          </T>
        </Text>
      ) : null}
    </View>
  );
  const hasActivity = periods.some((period) => (periodTotals.get(period)?.totalTokens ?? 0) > 0);
  const chart = (
    <ChartCard
      title={usageChartTitle(metric, hourly, days.length, m)}
      periods={periods}
      series={series}
      valueAt={(period, key) => models[split].valueAt(period, key, metric)}
      hasActivity={hasActivity}
      hourly={hourly}
      sinceDay={window.sinceDay}
      untilDay={window.untilDay}
      timeZone={window.timeZone}
      height={wide ? WIDE_CHART_HEIGHT : CHART_HEIGHT}
    />
  );
  const boxes = (
    <View className="gap-1">
      {kinds.map((kind, index) => (
        // The open card sits as far from the bars around it as the bars sit from each other.
        <View key={kind} className={kind === split ? (index === 0 ? "mb-2" : "my-2") : undefined}>
          <UsageBreakdownBox
            model={models[kind]}
            title={m(breakdownTitle(metric, kind))}
            open={kind === split}
            metric={metric}
            total={total}
            format={format}
            openParents={openSetOf(kind)}
            onToggleParent={(group) => onToggleParent(kind, group)}
            onOpen={() => onBreakdownChange(kind)}
            paint={paint}
            {...(kind === "provider" ? { extras: providerExtras } : {})}
            {...(kind === "speed" && merged.speedCost.premium > 0
              ? {
                  footer: (
                    <Text className="text-xs text-foreground-muted">
                      <T>
                        Premium{" "}
                        <Text className="text-xs tabular-nums text-foreground">
                          <Var>{formatUsd(merged.speedCost.premium, locale)}</Var>
                        </Text>
                      </T>
                    </Text>
                  ),
                }
              : {})}
          />
        </View>
      ))}
    </View>
  );

  return wide ? (
    <View className="flex-row items-start gap-6">
      <View className="min-w-0 flex-1">{chart}</View>
      <View className="w-80 gap-5">
        {summary}
        {chatGpt}
        {boxes}
      </View>
    </View>
  ) : (
    <View className="gap-5">
      {summary}
      {chatGpt}
      {chart}
      {boxes}
    </View>
  );
}

function UsageUpdating({
  dimmed,
  label,
  children,
}: {
  readonly dimmed: boolean;
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  // The delay keeps a quick refresh from flashing the content.
  const dimStyle = {
    opacity: dimmed ? 0.5 : 1,
    transitionProperty: "opacity",
    transitionDuration: reduceMotion ? 0 : 150,
    transitionDelay: dimmed ? 150 : 0,
  } as const;

  return (
    <View>
      <Animated.View style={dimStyle} accessibilityState={{ busy: dimmed }}>
        {children}
      </Animated.View>
      {label !== null ? (
        <Animated.View
          entering={FadeIn.delay(150).duration(150).reduceMotion(ReduceMotion.System)}
          accessibilityLiveRegion="polite"
          pointerEvents="none"
          className="absolute right-0 top-2 h-5 max-w-[55%] flex-row items-center gap-1.5"
        >
          <AppActivityIndicator size="small" colorClassName="accent-adaptive-sky-600-400" />
          <Text className="shrink text-sm text-adaptive-sky-600-400" numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

function ChartCard(props: {
  readonly title: string;
  readonly periods: readonly string[];
  readonly series: readonly UsageChartSeries[];
  readonly valueAt: (period: string, key: string) => number;
  readonly hasActivity: boolean;
  readonly hourly: boolean;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly timeZone: string;
  readonly height: number;
}) {
  const locale = useLocale();
  return (
    <View className="gap-4 rounded-[24px] border-continuous bg-grouped-card p-4">
      <Text className="text-sm font-t3-medium text-foreground">{props.title}</Text>
      {props.hasActivity ? (
        <UsageDailyChart
          days={props.periods}
          series={props.series}
          valueAt={props.valueAt}
          height={props.height}
        />
      ) : (
        <View style={{ height: props.height }} className="items-center justify-center">
          <Text className="text-base text-foreground-muted">
            <T>No activity in this window.</T>
          </Text>
        </View>
      )}
      <View className="flex-row items-center justify-between">
        <Text className="text-xs text-foreground-tertiary">
          {props.hourly
            ? usageAxisHourLabel(props.periods[0] ?? "", locale, props.timeZone)
            : usageAxisDayLabel(props.sinceDay, locale)}
        </Text>
        <Text className="text-xs text-foreground-tertiary">
          {props.hourly
            ? usageAxisHourLabel(
                props.periods[props.periods.length - 1] ?? "",
                locale,
                props.timeZone,
              )
            : usageAxisDayLabel(props.untilDay, locale)}
        </Text>
      </View>
    </View>
  );
}

function usageEnvironmentStatus(
  environment: EnvironmentUsageStatus,
  refreshing: boolean,
  resolve: MessageResolver,
): string {
  if (
    environment.summary &&
    !isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION)
  ) {
    return formatUsageContractMismatch(
      environment.label,
      {
        direction:
          environment.summary.contractVersion < USAGE_CONTRACT_VERSION
            ? "serverBehind"
            : "clientBehind",
      },
      resolve,
    );
  }
  if (environment.error)
    return environment.summary
      ? resolve(msg("{error} Showing saved totals.", { error: environment.error }))
      : environment.error;
  if (!environment.isConnected)
    return environment.summary
      ? resolve(msg("Disconnected · showing saved usage"))
      : resolve(msg("Waiting for connection…"));
  const progress = usageEnvironmentProgress(environment, refreshing);
  if (progress.phase === "loading") return resolve(msg("Loading usage…"));
  if (progress.phase === "stale") return resolve(msg("Updating usage…"));
  if (progress.phase === "partway")
    return updatingProvidersLabel(progress.providers, providerLabel, resolve);
  return resolve(msg("Usage up to date"));
}
