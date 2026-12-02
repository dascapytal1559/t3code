import {
  openedBarBands,
  opensIntoChildren,
  type BoxBand,
  type BoxGroup,
  type BoxModel,
  type PaintUsageSplit,
} from "@t3tools/client-runtime/usage-breakdowns";
import {
  emphasisPositions,
  emphasisStrength,
  isTopLeague,
} from "@t3tools/client-runtime/usage-emphasis";
import { formatPercent } from "@t3tools/shared/usageFormat";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

/** A provider row's extras: its icon, and the switch that leaves it out of the totals. */
export interface BoxRowExtras {
  readonly icon: ReactNode;
  readonly excluded: boolean;
  readonly onToggle: () => void;
}

const valueOf = (band: BoxBand, metric: "cost" | "tokens") =>
  metric === "cost" ? band.costUsd : band.totalTokens;

/** A band under this share of the bar would be a sliver under a point; the rows still list it. */
const SLIVER = 0.002;

function ShareBar({
  bands,
  metric,
}: {
  readonly bands: readonly BoxBand[];
  readonly metric: "cost" | "tokens";
}) {
  const total = bands.reduce((sum, band) => sum + valueOf(band, metric), 0);
  const shown = bands.filter((band) => total > 0 && valueOf(band, metric) > total * SLIVER);
  return (
    <View className="h-2 flex-row overflow-hidden rounded-sm bg-subtle">
      {shown.map((band) => (
        <View
          key={band.key}
          className="h-full"
          style={{ flex: valueOf(band, metric), backgroundColor: band.color }}
        />
      ))}
    </View>
  );
}

/**
 * One breakdown, as on desktop: a titled colour bar until it is the chart's split, then a card
 * whose rows list it largest first, with parents that open into their children.
 */
export function UsageBreakdownBox({
  model,
  title,
  open,
  metric,
  total,
  format,
  openParents,
  onToggleParent,
  onOpen,
  paint,
  extras,
  footer,
}: {
  readonly model: BoxModel;
  /** A translated title. */
  readonly title: string;
  readonly open: boolean;
  readonly metric: "cost" | "tokens";
  /** The window's total by the metric, for each row's share. */
  readonly total: number;
  readonly format: (value: number) => string;
  readonly openParents: ReadonlySet<string>;
  readonly onToggleParent: (group: string) => void;
  readonly onOpen: () => void;
  readonly paint: PaintUsageSplit;
  readonly extras?: Readonly<Record<string, BoxRowExtras>>;
  /** A line under the open card's rows. */
  readonly footer?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const label = (band: BoxBand) => (band.named ? band.label : m(band.label));
  const isOpen = (group: BoxGroup) => openParents.has(group.key) && opensIntoChildren(group);
  const barBands = model.groups
    .filter((group) => extras?.[group.key]?.excluded !== true)
    .flatMap((group) => (open && isOpen(group) ? openedBarBands(group, paint) : [group]));

  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={gt("Splits the chart this way")}
        onPress={onOpen}
        className="min-h-[44px] justify-center gap-1.5 py-1"
      >
        <Text className="text-xs text-foreground-muted">{title}</Text>
        <ShareBar bands={barBands} metric={metric} />
      </Pressable>
    );
  }

  const values = model.groups
    .flatMap((group) => [group, ...group.children])
    .map((band) => valueOf(band, metric));
  const positions = emphasisPositions(values);
  const emphasisOf = (band: BoxBand) => positions[values.indexOf(valueOf(band, metric))] ?? 1;

  const figures = (band: BoxBand, rowExtras: BoxRowExtras | undefined) => {
    const position = emphasisOf(band);
    return (
      <>
        <Text
          className={cn(
            "text-sm tabular-nums text-foreground",
            isTopLeague(position) ? "font-t3-semibold" : "font-t3-medium",
          )}
          style={{ opacity: emphasisStrength(position) }}
        >
          {format(valueOf(band, metric))}
        </Text>
        <Text
          className="w-16 text-right text-sm tabular-nums text-foreground-muted"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
        >
          {rowExtras?.excluded === true
            ? gt("Excluded", { $context: "provider left out of usage totals" })
            : formatPercent(total === 0 ? 0 : valueOf(band, metric) / total)}
        </Text>
      </>
    );
  };

  const rows = model.groups.flatMap((group) => {
    const rowExtras = extras?.[group.key];
    const opens = opensIntoChildren(group);
    const expanded = isOpen(group);
    const dot = (
      <View className="w-4 items-center">
        <View className="size-2.5 rounded-[3px]" style={{ backgroundColor: group.color }} />
      </View>
    );
    const name = (
      <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
        {rowExtras?.icon}
        <Text className="shrink text-sm font-t3-medium text-foreground" numberOfLines={1}>
          {label(group)}
        </Text>
        {opens ? (
          // The row's expanded state already tells a screen reader what the arrow shows.
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <SymbolView
              name="chevron.right"
              size={11}
              tintColorClassName="accent-icon-subtle"
              type="monochrome"
              style={expanded ? { transform: [{ rotate: "90deg" }] } : undefined}
            />
          </View>
        ) : null}
      </View>
    );
    const content = (
      <>
        {dot}
        {name}
        {figures(group, rowExtras)}
      </>
    );
    const rowClass = cn(
      "min-h-[44px] flex-row items-center gap-2 py-1.5",
      rowExtras?.excluded === true && "opacity-50",
    );
    const parentRow = opens ? (
      <Pressable
        key={group.key}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => onToggleParent(group.key)}
        className={rowClass}
      >
        {content}
      </Pressable>
    ) : rowExtras === undefined ? (
      <View key={group.key} className={rowClass}>
        {content}
      </View>
    ) : (
      <Pressable
        key={group.key}
        accessibilityRole="button"
        accessibilityState={{ selected: !rowExtras.excluded }}
        accessibilityHint={
          rowExtras.excluded
            ? gt("Counts this provider again")
            : gt("Leaves this provider out of every figure")
        }
        onPress={rowExtras.onToggle}
        className={rowClass}
      >
        {content}
      </Pressable>
    );
    const children = expanded ? group.children : [];
    return [
      parentRow,
      ...children.map((child, index) => (
        // As on desktop, a child is read, not tapped: its parent's row closes it.
        <Animated.View
          key={child.key}
          entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
          className="min-h-9 flex-row items-center gap-2 py-1"
        >
          {/* The tree from the open parent's square: a trunk, and a stroke turning into the row.
              The first stroke reaches up to the square; fading the whole tree keeps overlaps even. */}
          <View className="-my-1 w-4 self-stretch opacity-40">
            {index === children.length - 1 ? null : (
              <View className="absolute bottom-0 left-[7.5px] top-0 w-px bg-icon-subtle" />
            )}
            <View
              className={cn(
                "absolute bottom-1/2 left-[7.5px] -right-1 rounded-bl-md border-b border-l border-icon-subtle",
                index === 0 ? "-top-3" : "top-0",
              )}
            />
          </View>
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5 pl-1">
            <View
              className="size-2 shrink-0 rounded-[2px]"
              style={{ backgroundColor: child.color }}
            />
            <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
              {label(child)}
            </Text>
          </View>
          {figures(child, undefined)}
        </Animated.View>
      )),
    ];
  });

  return (
    <Animated.View
      entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
      accessibilityLabel={title}
      className="gap-3 rounded-[20px] border-continuous bg-grouped-card px-4 pb-2 pt-3.5"
    >
      <Text className="text-sm font-t3-medium text-foreground">{title}</Text>
      <ShareBar bands={barBands} metric={metric} />
      <View>{rows}</View>
      {footer === undefined ? null : <View className="pb-1.5">{footer}</View>}
    </Animated.View>
  );
}
