import { type RouteProp, useIsFocused, useRoute } from "@react-navigation/native";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageLoadingState,
  usageProgress,
} from "@t3tools/client-runtime/state/usage-progress";
import { collectUsageAnnotations } from "@t3tools/client-runtime/usage-annotations";
import type { UsageBreakdown } from "@t3tools/client-runtime/usage-breakdowns";
import { USAGE_PERIODS, type UsagePeriodDays } from "@t3tools/client-runtime/usage-periods";
import { EnvironmentId, USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@t3tools/contracts";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { formatUsageContractMismatch, usageSourceMessages } from "@t3tools/shared/usageFormatCopy";
import { isCompatibleUsageContractVersion } from "@t3tools/shared/usageMerge";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react-native";
import { type ReactNode, use, useRef, useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import type { MessageResolver } from "../../i18n/messages";
import { useReduceMotionEnabled } from "../../lib/appState";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useLimitsShowUsed } from "../../state/presentation";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { UsageAccessCard, type UsageAccessPrompt } from "./UsageAccessCard";
import { toggleUsageEnvironment } from "./usageEnvironmentSelection";
import { UsageChatGptLink } from "./UsageHeadline";
import { UsageLimitsSection } from "./UsageLimitsPooled";
import { useRefreshLimits } from "./UsageLimitsSection";
import {
  USAGE_WIDE_BOXES_WIDTH,
  USAGE_WIDE_COLUMN_GAP,
  UsageOverview,
  UsageOverviewSkeleton,
  type OpenParents,
} from "./UsageOverview";
import { PROVIDER_LABEL, PROVIDER_ORDER } from "./usageProviders";
import { UsageSwitch } from "./UsageSwitch";

type UsageView = "cost" | "tokens" | "limits";
const VIEW_OPTIONS = [
  { value: "cost", label: msg({ context: "usage view tab" })`Cost` },
  { value: "tokens", label: msg({ context: "usage view tab" })`Tokens` },
  { value: "limits", label: msg({ context: "usage view tab, subscription limits" })`Limits` },
] as const satisfies readonly { value: UsageView; label: string | Msg }[];
const QUOTAS_VIEW_LABEL = msg({ context: "usage view tab, subscription quotas" })`Quotas`;

// The desktop's periods, with labels short enough for six segments across a phone.
const PERIOD_LABELS = {
  1: {
    label: msg({ context: "short label for the past 24 hours" })`24h`,
    accessibilityLabel: msg("Past 24 hours"),
  },
  7: {
    label: msg({ context: "short label for the past 7 days" })`7d`,
    accessibilityLabel: msg("Past 7 days"),
  },
  30: {
    label: msg({ context: "short label for the past 30 days" })`30d`,
    accessibilityLabel: msg("Past 30 days"),
  },
  90: {
    label: msg({ context: "short label for the past 90 days" })`90d`,
    accessibilityLabel: msg("Past 90 days"),
  },
  180: {
    label: msg({ context: "short label for the past 6 months" })`6m`,
    accessibilityLabel: msg("Past 6 months"),
  },
  365: {
    label: msg({ context: "short label for the past 12 months" })`12m`,
    accessibilityLabel: msg("Past 12 months"),
  },
} as const satisfies Record<UsagePeriodDays, { label: string | Msg; accessibilityLabel: string }>;

/** The header's buttons sit this far in, so the page's edges line up under them. */
const PAGE_EDGE = 16;
// Below this the page keeps the phone's single column.
const WIDE_WIDTH = 600;
const MAX_CONTENT_WIDTH = 1080;
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];

export function UsageRouteScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
}) {
  const route = useRoute<RouteProp<{ Usage: { tab?: string } | undefined }, "Usage">>();
  return (
    <UsageScreen
      workspace={props.workspace}
      headerTrailing={props.headerTrailing}
      tabParam={route.params?.tab}
    />
  );
}

function UsageScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
  readonly tabParam: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const showUsed = useLimitsShowUsed();
  const viewOptions = VIEW_OPTIONS.map((option) => ({
    ...option,
    label: m(option.value === "limits" && showUsed ? QUOTAS_VIEW_LABEL : option.label),
  }));
  const periodOptions = USAGE_PERIODS.map((period) => ({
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
  const [openParents, setOpenParents] = useState<OpenParents>({});
  const [hiddenProviders, setHiddenProviders] = useState<ReadonlySet<UsageProviderKind>>(
    () => new Set(),
  );
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [measuredWidth, setWidth] = useState(0);
  // A workspace pane knows its width in the render that resizes it; measuring lags a frame.
  const width = useWorkspaceSettledContentWidth() ?? measuredWidth;
  const wide = width >= WIDE_WIDTH;
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: 30,
    window: makeWindow(30),
  }));
  const { days: windowDays, window } = windowSelection;
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const { environments, selectedEnvironments, shown, refresh } = useUsage(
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
  // While a new window loads, the page keeps the last one's figures and dims them.
  const showingKept = shown !== null && shown.window !== window;
  const shownEnvironments = shown?.environments ?? selectedEnvironments;
  const sourceMessages = usageSourceMessages(
    shownEnvironments.flatMap(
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
  const progress = usageProgress(
    selectedEnvironments,
    { refreshing: refreshingUsage, providerLabel },
    m,
  );
  const dimmed = showingKept || usageLoadingState(selectedEnvironments, refreshingUsage).partial;
  const selectWindow = (days: number) => {
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, windowDays === 1 ? "hour" : "day");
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

  const toggleProvider = (provider: UsageProviderKind) =>
    setHiddenProviders((current) => {
      const next = new Set(current);
      if (next.has(provider)) next.delete(provider);
      else next.add(provider);
      return next;
    });
  const showFilter = environments.length > 0 || selectedEnvironmentIds !== null;
  // Limits are not counted by provider here, so the provider choices show with cost and tokens.
  const filteringProviders = !showingLimits && hiddenProviders.size > 0;
  // A provider the window neither counts nor leaves out would be a row that does nothing.
  const usedProviders = PROVIDER_ORDER.filter((provider) =>
    [...(shown?.merged.providers ?? []), ...(shown?.merged.excludedProviders ?? [])].some(
      (entry) => entry.provider === provider && (entry.totalTokens > 0 || entry.costUsd > 0),
    ),
  );
  // The desktop's two header menus, as the two parts of the phone's one filter menu.
  const filterMenu = {
    title: gt`Filter usage`,
    icon:
      selectedEnvironmentIds === null && !filteringProviders
        ? ("line.3.horizontal.decrease" as const)
        : ("line.3.horizontal.decrease.circle.fill" as const),
    items: [
      {
        id: "environments",
        inline: true,
        items: [
          {
            id: "all",
            title: gt`All environments`,
            selected: selectedEnvironmentIds === null,
            onPress: () => setSelectedEnvironmentIds(null),
          },
          ...environments.map((environment) => ({
            id: `environment:${environment.environmentId}`,
            title: environment.label,
            subtitle: usageEnvironmentStatus(environment, refreshingUsage, m),
            selected:
              selectedEnvironmentIds === null ||
              selectedEnvironmentIds.has(environment.environmentId),
            onPress: () =>
              setSelectedEnvironmentIds((selected) =>
                toggleUsageEnvironment(selected, environments, environment.environmentId),
              ),
          })),
        ],
      },
      ...(showingLimits
        ? []
        : [
            {
              id: "providers",
              inline: true,
              items: [
                {
                  id: "all-providers",
                  title: gt`All providers`,
                  selected: hiddenProviders.size === 0,
                  onPress: () =>
                    setHiddenProviders(
                      hiddenProviders.size === 0 ? new Set(PROVIDER_ORDER) : new Set(),
                    ),
                },
                ...usedProviders.map((provider) => ({
                  id: `provider:${provider}`,
                  title: PROVIDER_LABEL[provider],
                  selected: !hiddenProviders.has(provider),
                  onPress: () => toggleProvider(provider),
                })),
              ],
            },
          ]),
    ],
  };

  const viewSwitch = (
    <UsageSwitch
      options={viewOptions}
      selected={view}
      onSelect={setView}
      role="tab"
      accessibilityLabel={gt`Usage view`}
    />
  );
  const periodSwitch = (
    <UsageSwitch
      options={periodOptions}
      selected={windowDays}
      onSelect={selectWindow}
      accessibilityLabel={gt`Usage period`}
    />
  );
  const notice = (text: string) => (
    <Text className="py-[56px] text-center text-sm text-foreground-muted">{text}</Text>
  );

  return (
    <SettingsScreen
      title={gt({ context: "screen title" })`Usage`}
      menus={showFilter ? [filterMenu] : undefined}
      trailing={props.headerTrailing}
      workspaceRoot={props.workspace}
    >
      {headerOnly ? null : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{
            paddingHorizontal: PAGE_EDGE,
            paddingTop: 8,
            paddingBottom: Math.max(insets.bottom, 18) + 18,
          }}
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
          <View className="w-full self-center" style={{ maxWidth: MAX_CONTENT_WIDTH }}>
            {/* The desktop's controls row, each switch over its column; a phone stacks the two. */}
            {wide ? (
              <View className="flex-row" style={{ gap: USAGE_WIDE_COLUMN_GAP }}>
                <View className="min-w-0 flex-1">{showingLimits ? null : periodSwitch}</View>
                <View style={{ width: USAGE_WIDE_BOXES_WIDTH }}>{viewSwitch}</View>
              </View>
            ) : (
              <View className="gap-[4px]">
                {viewSwitch}
                {showingLimits ? null : periodSwitch}
              </View>
            )}
            <Animated.View
              key={showingLimits ? "limits" : "usage"}
              entering={FadeIn.duration(160)}
              className="mt-[12px] gap-[12px]"
            >
              {accessPrompts.length > 0 ? (
                <UsageAccessCard prompts={accessPrompts} />
              ) : showingLimits ? (
                <UsageLimitsSection
                  now={limits.now}
                  width={Math.min(width - PAGE_EDGE * 2, MAX_CONTENT_WIDTH)}
                  failedLabels={limits.failedLabels}
                  selectedEnvironmentIds={selectedEnvironmentIds}
                />
              ) : selectedEnvironments.length === 0 ? (
                notice(
                  environments.length === 0
                    ? gt`Connect an environment to see usage.`
                    : gt`Select an environment to see usage.`,
                )
              ) : shown === null ? (
                <UsageOverviewSkeleton wide={wide} />
              ) : !canReadDiagnostics ? (
                <View className="gap-[8px] py-[56px]">
                  {selectedEnvironments.map((environment) => (
                    <Text
                      key={environment.environmentId}
                      className="text-center text-sm text-foreground-muted"
                    >
                      {selectedEnvironments.length > 1 ? `${environment.label}: ` : null}
                      {environment.error}
                    </Text>
                  ))}
                </View>
              ) : (
                <>
                  {shown.merged.duplicateSources.length > 0 ? (
                    <Text className="text-xs text-foreground-muted">
                      <T>
                        Counted once across environments sharing a transcript directory:{" "}
                        <Var>{shown.merged.duplicateSources.join(", ")}</Var>
                      </T>
                    </Text>
                  ) : null}
                  {sourceMessages.map((message) => (
                    <Text key={message} className="text-xs text-foreground-muted">
                      {message}
                    </Text>
                  ))}
                  <View>
                    <UsageOverview
                      merged={shown.merged}
                      metric={view === "tokens" ? "tokens" : "cost"}
                      window={shown.window}
                      wide={wide}
                      dimmed={dimmed}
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
                      onToggleProvider={toggleProvider}
                      annotations={collectUsageAnnotations(
                        shownEnvironments.map((environment) => environment.summary?.annotations),
                      )}
                      showAnnotations={showAnnotations}
                      onShowAnnotationsChange={setShowAnnotations}
                      chatGpt={
                        hiddenProviders.has("codex") ? null : (
                          <UsageChatGptLink selectedEnvironmentIds={selectedEnvironmentIds} />
                        )
                      }
                    />
                    <UsageUpdatingLabel label={progress.label} />
                  </View>
                </>
              )}
            </Animated.View>
          </View>
        </ScrollView>
      )}
    </SettingsScreen>
  );
}

/** What is still loading, beside the total; the figures themselves dim while it shows. */
function UsageUpdatingLabel({ label }: { readonly label: string | null }) {
  const reduceMotion = useReduceMotionEnabled();
  if (label === null) return null;
  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeIn.delay(150).duration(150)}
      accessibilityLiveRegion="polite"
      pointerEvents="none"
      className="absolute right-0 top-[12px] h-[17px] max-w-[55%] flex-row items-center gap-[6px]"
    >
      <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
      <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
        {label}
      </Text>
    </Animated.View>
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
      ? resolve(msg`${{ error: environment.error }} Showing saved totals.`)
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
