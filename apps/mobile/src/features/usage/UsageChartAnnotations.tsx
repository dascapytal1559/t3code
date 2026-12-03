import {
  layoutAnnotationChips,
  type PlacedUsageAnnotation,
} from "@t3tools/client-runtime/usage-annotations";
import type { UsageAnnotation } from "@t3tools/contracts";
import { useLocale } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { T3Wordmark } from "../../components/T3Wordmark";
import { AppText as Text } from "../../components/ui/AppText";
import { usageAxisDayLabel } from "./usageAxisLabels";

const CHIP_HEIGHT = 24;
const CHIP_ROW_GAP = 4;
/** The line from the top of the strip down to a first-row chip. */
const LINE_LENGTH = 6;
const DOT_SIZE = 6;

const keyOf = ({ date, label, logo }: UsageAnnotation) => `${date}:${label}:${logo ?? ""}`;
const rowTop = (row: number) => LINE_LENGTH + row * (CHIP_HEIGHT + CHIP_ROW_GAP);

/**
 * The chart's annotations, under its axis: each chip hangs on a line from its date's place on the
 * bars' zero line, in as many rows as overlapping chips need.
 */
export function UsageChartAnnotations({
  placed,
  periodCount,
  plotWidth,
  rise,
}: {
  readonly placed: readonly PlacedUsageAnnotation[];
  readonly periodCount: number;
  readonly plotWidth: number;
  /** How far above the strip the bars' zero line sits. */
  readonly rise: number;
}) {
  const locale = useLocale();
  // Chips are placed from their drawn widths, so each is measured once before it shows.
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const measured = placed.every(({ annotation }) => widths[keyOf(annotation)] !== undefined);
  const layout = measured
    ? layoutAnnotationChips({
        chips: placed.map(({ annotation, index }) => ({
          index,
          width: widths[keyOf(annotation)] ?? 0,
        })),
        periodCount,
        plotWidth,
      })
    : [];
  const rows = Math.max(0, ...layout.map(({ row }) => row + 1));

  return (
    <View style={{ height: rows === 0 ? CHIP_HEIGHT + LINE_LENGTH : rowTop(rows) - CHIP_ROW_GAP }}>
      {/* Lines first, so a later row's line never crosses an earlier row's chip. */}
      {layout.map(({ x, row }, slot) => (
        <View
          key={`line:${keyOf(placed[slot]!.annotation)}`}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
        >
          <View
            className="absolute w-px bg-foreground"
            style={{ left: x - 0.5, top: -rise, height: rise + rowTop(row) }}
          />
          <View
            className="absolute rounded-full bg-foreground"
            style={{
              width: DOT_SIZE,
              height: DOT_SIZE,
              left: x - DOT_SIZE / 2,
              top: -rise - DOT_SIZE / 2,
            }}
          />
        </View>
      ))}
      {placed.map(({ annotation }, slot) => {
        const key = keyOf(annotation);
        const place = layout[slot];
        return (
          <View
            key={key}
            accessible
            accessibilityLabel={`${usageAxisDayLabel(annotation.date, locale)}: ${annotation.label}`}
            onLayout={(event) => {
              const { width } = event.nativeEvent.layout;
              setWidths((current) =>
                current[key] === width ? current : { ...current, [key]: width },
              );
            }}
            className="absolute flex-row items-center gap-[4px] rounded-[6px] bg-foreground px-[8px]"
            style={{
              height: CHIP_HEIGHT,
              left: place?.left ?? 0,
              top: place === undefined ? 0 : rowTop(place.row),
              opacity: place === undefined ? 0 : 1,
            }}
          >
            <Text numberOfLines={1} className="text-2xs font-t3-bold text-screen">
              {annotation.label}
            </Text>
            {annotation.logo === "t3" ? (
              <View className="h-[16px] justify-center rounded-[4px] bg-primary px-[3px]">
                <T3Wordmark height={8} colorClassName="accent-primary-foreground" />
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
