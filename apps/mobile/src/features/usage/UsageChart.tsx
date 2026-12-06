import type { PlacedUsageAnnotation } from "@t3tools/client-runtime/usage-annotations";
import {
  axisLabelIndices,
  buildPeriodColumns,
  chartScale,
  type ChartBand,
} from "@t3tools/client-runtime/usage-chart";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { T, useGT, useLocale } from "gt-react-native";
import { useMemo, useState, type ReactNode } from "react";
import { PixelRatio, Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { Path, Svg } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { UsageChartAnnotations } from "./UsageChartAnnotations";
import {
  bandPaths,
  barSlots,
  periodIndexAt,
  readoutLeft,
  tickRows,
  zeroLineY,
} from "./usageChartLayout";
import { useUsageInk } from "./usageInk";
import { useFigureDim, useUsageMotion, type BarsChange } from "./usageMotion";

/** One band of the stacked bars: a provider, a device or a kind of work. */
export interface UsageChartSeries extends ChartBand {
  readonly label: string;
  readonly color: string;
  /** Drawn before the label in the readout; a colour dot when absent. */
  readonly icon?: ReactNode;
}

const AXIS_LABEL_HEIGHT = 14;
const AXIS_LABEL_WIDTH = 96;
/** The plot to the x-axis labels, and those to what hangs under them. */
const AXIS_GAP = 4;
const ANNOTATION_GAP = 6;

/**
 * The desktop's chart on a phone: flat stacked bars over gridlines, the scale down the right, at
 * most five dates along the foot, and a mirror chart where the breakdown splits in two. Touching a
 * bar reads its period out, as hovering does on the desktop.
 */
export function UsageChart({
  title,
  caption,
  scope,
  periods,
  series,
  valueAt,
  metric,
  hasActivity,
  axisLabel,
  readoutLabel,
  dimmed,
  barsKey,
  barsChange,
  annotations,
  annotationToggle,
  height,
}: {
  readonly title: string;
  /** What the chart shows, read out in place of the bars. */
  readonly caption: string;
  /** The window and metric: a touched period is forgotten when either changes. */
  readonly scope: string;
  readonly periods: readonly string[];
  readonly series: readonly UsageChartSeries[];
  readonly valueAt: (period: string, key: string) => number;
  readonly metric: "cost" | "tokens";
  readonly hasActivity: boolean;
  readonly axisLabel: (period: string) => string;
  readonly readoutLabel: (period: string) => string;
  /** Its figures are still arriving. */
  readonly dimmed: boolean;
  /** Names the bars drawn; a new name plays `barsChange` from the old bars to the new. */
  readonly barsKey: string;
  readonly barsChange: BarsChange;
  readonly annotations: readonly PlacedUsageAnnotation[];
  /** Shown when the window has annotations to show or hide. */
  readonly annotationToggle?: {
    readonly shown: boolean;
    readonly onChange: (shown: boolean) => void;
  };
  readonly height: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const motion = useUsageMotion();
  const ink = useUsageInk();
  const barsDim = useFigureDim(dimmed);
  const [plotWidth, setPlotWidth] = useState(0);
  const [touched, setTouched] = useState<string | null>(null);
  // Another window or metric puts the readout away for good, not only while it is off screen.
  const [touchedScope, setTouchedScope] = useState(scope);
  if (touchedScope !== scope) {
    setTouchedScope(scope);
    setTouched(null);
  }
  const [readoutWidth, setReadoutWidth] = useState(0);

  const columns = buildPeriodColumns(periods, series, valueAt);
  // Labels show whole tokens or whole cents, so finer steps would repeat a label.
  const scale = chartScale(columns, series, metric === "tokens" ? 1 : 0.01);
  const rows = tickRows(scale, height);
  const pixelRatio = PixelRatio.get();
  const paths = bandPaths({
    columns,
    series,
    max: scale.max,
    slots: barSlots(periods.length, plotWidth, pixelRatio),
    height,
    pixelRatio,
  });
  const zeroY = zeroLineY(height, scale.mirrored);
  // A gridline lands on whole device pixels, and the foot's sits inside the plot, not under it.
  const lineTop = (y: number) => Math.round(y * pixelRatio) / pixelRatio - (y >= height ? 1 : 0);
  const format = metric === "tokens" ? formatTokens : (value: number) => formatUsd(value, locale);
  const tickLabel = (tick: number) => (tick === 0 ? "0" : format(tick));

  const touchedIndex = touched === null ? -1 : periods.indexOf(touched);
  const selected = touchedIndex >= 0 ? touchedIndex : null;
  const selectIndex = (index: number | null) =>
    setTouched(index === null ? null : (periods[index] ?? null));
  const readout = (index: number) => {
    const column = columns[index];
    const parts = series.map(
      (entry, slot) => `${entry.label} ${format(column?.bands[slot]?.value ?? 0)}`,
    );
    const total = series.length > 1 ? [gt`Total ${{ value: format(column?.total ?? 0) }}`] : [];
    return `${readoutLabel(periods[index] ?? "")}: ${[...parts, ...total].join(", ")}`;
  };

  // A sideways drag reads each period it crosses; a tap reads one, or puts the readout away.
  const inspect = useMemo(() => {
    const periodAt = (x: number) => {
      const index = periodIndexAt(x, plotWidth, periods.length);
      return index === null ? undefined : periods[index];
    };
    const read = (x: number) => {
      const period = periodAt(x);
      if (period !== undefined) setTouched(period);
    };
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
    const drag = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX([-6, 6])
      .failOffsetY([-10, 10])
      .onStart((event) => read(event.x))
      .onUpdate((event) => read(event.x));
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Tap is a gesture factory, not a React component.
    const tap = Gesture.Tap()
      .runOnJS(true)
      .onEnd((event, success) => {
        const period = success ? periodAt(event.x) : undefined;
        if (period === undefined) return;
        setTouched((current) => (current === period ? null : period));
      });
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Exclusive is a gesture factory, not a React component.
    return Gesture.Exclusive(drag, tap);
  }, [periods, plotWidth]);

  const step = periods.length === 0 ? 0 : plotWidth / periods.length;
  const firstPeriod = periods[0];
  const lastPeriod = periods.at(-1);
  // Past a week the edge bars hug the plot's sides, so their labels align to the sides.
  const pinned = periods.length > 7;
  const tickSizer = (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="h-0 overflow-hidden"
    >
      {scale.labeled
        ? scale.ticks.map((tick) => (
            <Text key={tick} className="text-3xs tabular-nums">
              {tickLabel(tick)}
            </Text>
          ))
        : null}
    </View>
  );

  return (
    <View>
      <View className="flex-row items-center">
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
        >
          {title}
        </Text>
        {annotationToggle === undefined ? null : (
          // 44 pt to touch, in a row no taller than its title: the margins take the rest back.
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={gt`Chart annotations`}
            accessibilityState={{ checked: annotationToggle.shown }}
            onPress={() => annotationToggle.onChange(!annotationToggle.shown)}
            className="-my-[12.5px] size-[44px] items-end justify-center active:opacity-60"
          >
            {/* The desktop's signpost toggle: raised on the switches' track colour while on. */}
            <View
              className="size-[28px] items-center justify-center rounded-[8px] border-continuous"
              style={annotationToggle.shown ? { backgroundColor: ink.track } : undefined}
            >
              <SymbolView
                name="signpost.right"
                size={15}
                tintColorClassName={
                  annotationToggle.shown ? "accent-foreground" : "accent-foreground-muted"
                }
              />
            </View>
          </Pressable>
        )}
      </View>

      {!hasActivity ? (
        <View
          className="mt-[12px] items-center justify-center"
          style={{ height: height + AXIS_GAP + AXIS_LABEL_HEIGHT }}
        >
          <Text className="text-sm text-foreground-muted">
            <T>No activity in this window.</T>
          </Text>
        </View>
      ) : (
        <View className="mt-[12px] flex-row gap-[8px]">
          <View className="min-w-0 flex-1">
            <GestureDetector gesture={inspect}>
              <View
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={caption}
                accessibilityValue={{
                  text:
                    selected !== null
                      ? readout(selected)
                      : firstPeriod === undefined || lastPeriod === undefined
                        ? ""
                        : `${axisLabel(firstPeriod)} – ${axisLabel(lastPeriod)}`,
                }}
                accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                onAccessibilityAction={(event) => {
                  const last = periods.length - 1;
                  if (event.nativeEvent.actionName === "increment") {
                    selectIndex(selected === null ? last : Math.min(last, selected + 1));
                  } else if (event.nativeEvent.actionName === "decrement") {
                    selectIndex(selected === null ? last : Math.max(0, selected - 1));
                  }
                }}
                onLayout={(event) => setPlotWidth(event.nativeEvent.layout.width)}
                style={{ height }}
              >
                {rows.map((row) => (
                  <View
                    key={row.key}
                    className="absolute inset-x-0 h-px bg-border"
                    style={{ top: lineTop(row.y) }}
                  />
                ))}
                {selected === null ? null : (
                  <View
                    className="absolute inset-y-0 bg-foreground/8"
                    style={{ left: selected * step, width: step }}
                  />
                )}
                <Animated.View style={barsDim} className="absolute inset-0">
                  {/* Skip bar exit/enter when the chart unmounts or changes scope so old bars do not linger over Limits or another metric. */}
                  <LayoutAnimationConfig key={scope} skipEntering skipExiting>
                    <View collapsable={false} className="absolute inset-0">
                      <Animated.View
                        key={barsKey}
                        entering={motion.barsEnter(barsChange)}
                        exiting={motion.barsExit(barsChange)}
                        className="absolute inset-0"
                        style={{ transformOrigin: ["50%", zeroY, 0] }}
                      >
                        {plotWidth > 0 ? (
                          <Svg width={plotWidth} height={height}>
                            {series.map((entry, slot) =>
                              paths[slot] ? (
                                <Path key={entry.key} d={paths[slot]} fill={entry.color} />
                              ) : null,
                            )}
                          </Svg>
                        ) : null}
                      </Animated.View>
                    </View>
                  </LayoutAnimationConfig>
                </Animated.View>
              </View>
            </GestureDetector>

            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ height: AXIS_LABEL_HEIGHT, marginTop: AXIS_GAP }}
            >
              {plotWidth === 0
                ? null
                : axisLabelIndices(periods.length).map((index) => {
                    const edge =
                      pinned && index === 0
                        ? "left"
                        : pinned && index === periods.length - 1
                          ? "right"
                          : null;
                    return (
                      <Text
                        key={periods[index]}
                        numberOfLines={1}
                        className={cn(
                          "absolute text-3xs uppercase text-foreground-muted",
                          edge === "left"
                            ? "text-left"
                            : edge === "right"
                              ? "text-right"
                              : "text-center",
                        )}
                        style={
                          edge === "left"
                            ? { left: 0, width: AXIS_LABEL_WIDTH }
                            : edge === "right"
                              ? { right: 0, width: AXIS_LABEL_WIDTH }
                              : {
                                  left: (index + 0.5) * step - AXIS_LABEL_WIDTH / 2,
                                  width: AXIS_LABEL_WIDTH,
                                }
                        }
                      >
                        {axisLabel(periods[index] ?? "")}
                      </Text>
                    );
                  })}
            </View>

            {annotations.length === 0 || plotWidth === 0 ? null : (
              <View style={{ marginTop: ANNOTATION_GAP }}>
                <UsageChartAnnotations
                  placed={annotations}
                  periodCount={periods.length}
                  plotWidth={plotWidth}
                  // From the strip up over the axis labels to the bars' zero line.
                  rise={height - zeroY + AXIS_GAP + AXIS_LABEL_HEIGHT + ANNOTATION_GAP}
                />
              </View>
            )}
            {selected === null ? null : (
              // Last in the column, so it floats over the annotations' lines as well as the bars.
              <View
                pointerEvents="none"
                onLayout={(event) => setReadoutWidth(event.nativeEvent.layout.width)}
                className="absolute top-0 min-w-[144px] rounded-[12px] border border-border border-continuous bg-card px-[10px] py-[8px]"
                style={{
                  maxWidth: plotWidth,
                  opacity: readoutWidth === 0 ? 0 : 1,
                  left: readoutLeft({
                    index: selected,
                    count: periods.length,
                    plotWidth,
                    width: readoutWidth,
                  }),
                  boxShadow: "0 8px 24px rgba(0, 0, 0, 0.16)",
                }}
              >
                <Text numberOfLines={1} className="mb-[4px] text-xs text-foreground-muted">
                  {readoutLabel(periods[selected] ?? "")}
                </Text>
                {series.map((entry, slot) => (
                  <View
                    key={entry.key}
                    className="flex-row items-center justify-between gap-[12px]"
                  >
                    <View className="shrink flex-row items-center gap-[6px]">
                      {entry.icon ?? (
                        <View
                          className="size-[8px] rounded-full"
                          style={{ backgroundColor: entry.color }}
                        />
                      )}
                      <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
                        {entry.label}
                      </Text>
                    </View>
                    <Text className="text-xs tabular-nums text-foreground">
                      {format(columns[selected]?.bands[slot]?.value ?? 0)}
                    </Text>
                  </View>
                ))}
                {series.length > 1 ? (
                  <View className="mt-[4px] flex-row items-center justify-between gap-[12px] border-t border-border pt-[4px]">
                    <Text className="text-xs text-foreground-muted">
                      <T>Total</T>
                    </Text>
                    <Text className="text-xs tabular-nums text-foreground">
                      {format(columns[selected]?.total ?? 0)}
                    </Text>
                  </View>
                ) : null}
              </View>
            )}
          </View>

          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ height }}
          >
            {tickSizer}
            {scale.labeled
              ? rows.map((row) => (
                  <Text
                    key={row.key}
                    numberOfLines={1}
                    className="absolute right-0 text-3xs tabular-nums text-foreground-muted"
                    style={{ top: lineTop(row.y) - 7 }}
                  >
                    {tickLabel(row.tick)}
                  </Text>
                ))
              : null}
          </View>
        </View>
      )}
    </View>
  );
}
