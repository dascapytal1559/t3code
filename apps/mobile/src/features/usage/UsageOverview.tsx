import type { SelectedUsage } from "@t3tools/client-runtime/state/usage";
import { placeUsageAnnotations } from "@t3tools/client-runtime/usage-annotations";
import {
  breakdownTitle,
  chartBands,
  deviceBox,
  lowerBandKeys,
  processBox,
  providerBox,
  shownBreakdowns,
  speedBox,
  typeBox,
  usageChartCaption,
  workBox,
  workSpreadLine,
  type BoxModel,
  type UsageBreakdown,
  boxBandLabel,
} from "@t3tools/client-runtime/usage-breakdowns";
import { usageChartTitle } from "@t3tools/client-runtime/usage-periods";
import type { UsageAnnotation, UsageProviderKind, UsageSummaryInput } from "@t3tools/contracts";
import {
  enumerateDays,
  enumerateHourStarts,
  formatTokens,
  formatUsd,
  formatUsdShort,
} from "@t3tools/shared/usageFormat";
import { T, useLocale, useMessages, Var } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { usageAxisDayLabel, usageAxisHourLabel, usageReadoutHourLabel } from "./usageAxisLabels";
import type { BreakdownRowExtras } from "./UsageBreakdownCard";
import { UsageBreakdownTabs } from "./UsageBreakdownTabs";
import { UsageChart, type UsageChartSeries } from "./UsageChart";
import { UsageHeadline } from "./UsageHeadline";
import { useUsageInk } from "./usageInk";
import type { BarsChange } from "./usageMotion";
import {
  PROVIDER_LABEL,
  PROVIDER_ORDER,
  useProviderColors,
  usageProviderDriver,
} from "./usageProviders";

// A phone's chart is short enough that the busiest breakdown fits the screen under it.
const CHART_HEIGHT = 160;
const WIDE_CHART_HEIGHT = 260;
/** The desktop's gap between the page's parts. */
const SECTION_GAP = 20;
/** A phone's single column packs its parts closer, so the page fits one screen. */
const NARROW_SECTION_GAP = 12;
/** A wide pane's two columns, the desktop's gap apart; the page's switches sit on the same two. */
export const USAGE_WIDE_COLUMN_GAP = 24;
export const USAGE_WIDE_BOXES_WIDTH = 320;

export type OpenParents = Readonly<Partial<Record<UsageBreakdown, ReadonlySet<string>>>>;
const NO_PARENTS: ReadonlySet<string> = new Set();

/**
 * The desktop's overview on a phone, in its narrow layout's order: the total, the chart, then the
 * breakdowns, as tabs over one card. The open tab is how the chart splits its bars. A wide pane
 * sets the chart beside the total and the breakdowns, as the desktop's wide layout does.
 */
export function UsageOverview({
  merged,
  metric,
  window,
  wide,
  dimmed,
  breakdown,
  onBreakdownChange,
  openParents,
  onToggleParent,
  hiddenProviders,
  onToggleProvider,
  annotations,
  showAnnotations,
  onShowAnnotationsChange,
  chatGpt,
}: {
  readonly merged: SelectedUsage;
  readonly metric: "cost" | "tokens";
  /** The window `merged` covers. */
  readonly window: UsageSummaryInput;
  readonly wide: boolean;
  /** Its figures are still arriving. */
  readonly dimmed: boolean;
  readonly breakdown: UsageBreakdown;
  readonly onBreakdownChange: (breakdown: UsageBreakdown) => void;
  readonly openParents: OpenParents;
  readonly onToggleParent: (kind: UsageBreakdown, group: string) => void;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly onToggleProvider: (provider: UsageProviderKind) => void;
  readonly annotations: readonly UsageAnnotation[];
  readonly showAnnotations: boolean;
  readonly onShowAnnotationsChange: (shown: boolean) => void;
  readonly chatGpt: ReactNode;
}) {
  const m = useMessages();
  const locale = useLocale();
  const ink = useUsageInk();
  const providerColors = useProviderColors();
  const [barsChange, setBarsChange] = useState<BarsChange>("switch");
  const hourly = window.resolution === "hour";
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
    device: deviceBox(merged, metric, hourly, ink.paint),
    process: processBox(merged, metric, hourly, ink.paint),
    work: workBox(merged, metric, hourly, ink.paint),
    type: typeBox(merged, metric, hourly, ink.paint),
    speed: speedBox(merged, hourly, ink.paint),
  };
  const kinds = shownBreakdowns(metric, merged.speedCost.fast + merged.speedCost.ultrafast);
  // A breakdown this view does not show, such as speed in the token view, leaves the chart by provider.
  const split = kinds.includes(breakdown) ? breakdown : "provider";
  const openSetOf = (kind: UsageBreakdown) => openParents[kind] ?? NO_PARENTS;
  const lower = lowerBandKeys(models[split]);
  const series: readonly UsageChartSeries[] = chartBands(models[split], openSetOf(split), ink.paint)
    .filter((band) => split !== "provider" || !hiddenProviders.has(band.key as UsageProviderKind))
    .map((band) => ({
      key: band.key,
      label: boxBandLabel(band, m),
      color: band.color,
      ...(lower?.has(band.key) === true ? { below: true } : {}),
      ...(split === "provider"
        ? {
            icon: (
              <ProviderIcon
                provider={usageProviderDriver(band.key as UsageProviderKind)}
                size={12}
              />
            ),
          }
        : {}),
    }));
  const providerExtras: Record<string, BreakdownRowExtras> = Object.fromEntries(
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
  const hasActivity = periods.some((period) => (periodTotals.get(period)?.totalTokens ?? 0) > 0);

  const chart = (
    <UsageChart
      title={usageChartTitle(metric, hourly, days.length, m)}
      caption={m(usageChartCaption(metric, hourly ? "hour" : "day", split))}
      scope={`${metric}:${window.sinceDay}:${window.untilDay}:${window.resolution}`}
      periods={periods}
      series={series}
      valueAt={(period, key) => models[split].valueAt(period, key, metric)}
      metric={metric}
      hasActivity={hasActivity}
      axisLabel={(period) =>
        hourly
          ? usageAxisHourLabel(period, locale, window.timeZone)
          : usageAxisDayLabel(period, locale)
      }
      readoutLabel={(period) =>
        hourly
          ? usageReadoutHourLabel(period, window.untilTime, locale, window.timeZone, m)
          : usageAxisDayLabel(period, locale)
      }
      dimmed={dimmed}
      barsKey={`${split}:${[...openSetOf(split)].join(",")}`}
      barsChange={barsChange}
      annotations={placeUsageAnnotations(
        showAnnotations ? annotations : [],
        periods,
        hourly ? "hour" : "day",
        window.timeZone,
      )}
      {...(annotations.length === 0
        ? {}
        : { annotationToggle: { shown: showAnnotations, onChange: onShowAnnotationsChange } })}
      height={wide ? WIDE_CHART_HEIGHT : CHART_HEIGHT}
    />
  );
  const boxes = (
    <UsageBreakdownTabs
      kinds={kinds}
      open={split}
      models={models}
      titleOf={(kind) => m(breakdownTitle(metric, kind))}
      metric={metric}
      total={total}
      format={format}
      openParentsOf={openSetOf}
      onToggleParent={(kind, group) => {
        setBarsChange("split");
        onToggleParent(kind, group);
      }}
      onOpen={(kind) => {
        setBarsChange("switch");
        onBreakdownChange(kind);
      }}
      extras={{ provider: providerExtras }}
      footers={{
        ...(merged.speedCost.premium > 0
          ? {
              speed: (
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
          : {}),
        ...(models.work.spread === undefined
          ? {}
          : {
              work: (
                <Text className="text-xs text-foreground-muted">
                  {workSpreadLine(models.work.spread, format(valueOf(models.work.spread)), m)}
                </Text>
              ),
            }),
      }}
      dimmed={dimmed}
    />
  );

  return (
    <UsageOverviewLayout
      wide={wide}
      headline={
        <>
          <UsageHeadline merged={merged} metric={metric} dimmed={dimmed} />
          {chatGpt}
        </>
      }
      chart={chart}
      boxes={boxes}
    />
  );
}

/** The overview's parts in the desktop's two layouts: one column, or the chart beside the rest. */
function UsageOverviewLayout({
  wide,
  headline,
  chart,
  boxes,
}: {
  readonly wide: boolean;
  readonly headline: ReactNode;
  readonly chart: ReactNode;
  readonly boxes: ReactNode;
}) {
  return wide ? (
    <View className="flex-row items-start" style={{ gap: USAGE_WIDE_COLUMN_GAP }}>
      <View className="min-w-0 flex-1">{chart}</View>
      <View style={{ width: USAGE_WIDE_BOXES_WIDTH, gap: SECTION_GAP }}>
        <View>{headline}</View>
        <View>{boxes}</View>
      </View>
    </View>
  ) : (
    <View style={{ gap: NARROW_SECTION_GAP }}>
      <View>{headline}</View>
      {chart}
      <View>{boxes}</View>
    </View>
  );
}

const SKELETON_ROWS = [80, 64, 96, 56];
const SKELETON_TABS = [64, 54, 62, 44, 72];

/** The overview's shape while its first figures load: still blocks, with no shimmer to repaint. */
export function UsageOverviewSkeleton({ wide }: { readonly wide: boolean }) {
  const ink = useUsageInk();
  const block = (width: number | `${number}%`, height: number, radius = 4) => (
    <View style={{ width, height, borderRadius: radius, backgroundColor: ink.track }} />
  );
  const line = (lineHeight: number, child: ReactNode) => (
    <View className="justify-center" style={{ height: lineHeight }}>
      {child}
    </View>
  );
  const height = wide ? WIDE_CHART_HEIGHT : CHART_HEIGHT;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <UsageOverviewLayout
        wide={wide}
        headline={
          <View className="gap-[4px]">
            {line(40, block(128, 30))}
            {line(17, block(208, 11))}
          </View>
        }
        chart={
          <View>
            {line(19, block(144, 12))}
            <View className="mt-[12px]">{block("100%", height, 12)}</View>
            <View className="mt-[4px]">{line(14, block("100%", 9))}</View>
          </View>
        }
        boxes={
          <View className="gap-[6px]">
            <View className="h-[36px] flex-row items-center gap-[12px]">
              {SKELETON_TABS.map((width) => (
                <View key={width}>
                  {width === SKELETON_TABS[0] ? block(width, 28, 14) : block(width, 11)}
                </View>
              ))}
            </View>
            <View className="rounded-[12px] border border-border border-continuous bg-card px-[14px] py-[4px]">
              {SKELETON_ROWS.map((width) => (
                <View key={width} className="h-[30px] flex-row items-center gap-[8px]">
                  {block(8, 8, 2)}
                  <View className="flex-1">{block(width, 11)}</View>
                  {block(40, 11)}
                  {block(28, 11)}
                </View>
              ))}
            </View>
          </View>
        }
      />
    </View>
  );
}
