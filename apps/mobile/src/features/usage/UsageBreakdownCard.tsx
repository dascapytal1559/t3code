import type { BoxBand, BoxModel } from "@t3tools/client-runtime/usage-breakdowns";
import { isTopLeague } from "@t3tools/client-runtime/usage-emphasis";
import { formatPercent } from "@t3tools/shared/usageFormat";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { breakdownBarBands, breakdownRows, type BreakdownRow } from "./usageBreakdownRows";
import { useUsageInk } from "./usageInk";
import { useFigureDim, useUsageMotion } from "./usageMotion";
import { UsageShareBar } from "./UsageShareBar";

/** A provider row's extras: its mark, and the tap that leaves it out of the totals. */
export interface BreakdownRowExtras {
  readonly icon?: ReactNode;
  readonly excluded?: boolean;
  readonly onToggle?: () => void;
}

/** The widest a share can read, so every row's share column is one width and the figures line up. */
const SHARE_SIZERS = ["100.0%", ">99.9%"];
const GROUP_ROW_HEIGHT = 44;
const CHILD_ROW_HEIGHT = 32;
/** How far a first child's branch climbs to meet its parent's swatch. */
const BRANCH_RISE = (GROUP_ROW_HEIGHT - 8) / 2 - 2;

/**
 * The open breakdown, as the desktop draws it: the colour bar over one row per band, each with its
 * figure and its share of the window. A parent row opens into its children; a provider row leaves
 * that provider out of the totals. Every row that does something is 44 pt tall.
 */
export function UsageBreakdownCard({
  model,
  title,
  metric,
  total,
  format,
  openParents,
  onToggleParent,
  extras,
  footer,
  dimmed,
}: {
  readonly model: BoxModel;
  /** A translated title, read out for the card. */
  readonly title: string;
  readonly metric: "cost" | "tokens";
  /** The window's total by the metric, for each row's share. */
  readonly total: number;
  readonly format: (value: number) => string;
  readonly openParents: ReadonlySet<string>;
  readonly onToggleParent: (group: string) => void;
  readonly extras?: Readonly<Record<string, BreakdownRowExtras>>;
  /** A line under the rows. */
  readonly footer?: ReactNode;
  /** Its figures are still arriving. */
  readonly dimmed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const ink = useUsageInk();
  const figureDim = useFigureDim(dimmed);
  const motion = useUsageMotion();
  const label = (band: BoxBand) => (band.named ? band.label : m(band.label));
  const rows = breakdownRows(model, openParents, metric, total);
  const excludedLabel = gt("Excluded", { $context: "provider left out of usage totals" });
  const anyExcluded = model.groups.some((group) => extras?.[group.key]?.excluded === true);
  const shareSizers = anyExcluded ? [...SHARE_SIZERS, excludedLabel] : SHARE_SIZERS;
  const lastRow = rows.at(-1);

  const trailing = (row: BreakdownRow, excluded: boolean) => {
    const share = excluded ? excludedLabel : formatPercent(row.share);
    return (
      <Animated.View style={figureDim} className="flex-row items-center gap-[8px]">
        <Text
          numberOfLines={1}
          className={cn(
            "text-xs tabular-nums",
            isTopLeague(row.emphasis) && !excluded ? "font-t3-bold" : "font-t3-medium",
            excluded && "text-foreground-muted",
          )}
          style={excluded ? undefined : { color: ink.emphasis(row.emphasis) }}
        >
          {format(row.value)}
        </Text>
        <View className="items-end">
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="h-0 overflow-hidden"
          >
            {shareSizers.map((sizer) => (
              <Text key={sizer} className="text-xs tabular-nums">
                {sizer}
              </Text>
            ))}
          </View>
          <Text numberOfLines={1} className="text-xs tabular-nums text-foreground-muted">
            {share}
          </Text>
        </View>
      </Animated.View>
    );
  };

  const groupRow = (row: BreakdownRow) => {
    const { band } = row;
    const rowExtras = extras?.[band.key];
    const excluded = rowExtras?.excluded === true;
    const name = label(band);
    const content = (
      <>
        <View
          className="size-[8px] rounded-[2px]"
          style={{ backgroundColor: band.color, opacity: excluded ? 0.4 : 1 }}
        />
        <View className="min-w-0 flex-1 flex-row items-center gap-[6px]">
          {rowExtras?.icon === undefined ? null : (
            <View style={{ opacity: excluded ? 0.5 : 1 }}>{rowExtras.icon}</View>
          )}
          <Text
            numberOfLines={1}
            className={cn(
              "shrink text-xs font-t3-medium",
              excluded ? "text-foreground-muted" : "text-foreground",
            )}
          >
            {name}
          </Text>
          {row.opens ? (
            <Animated.View
              style={{
                transform: [{ rotate: row.expanded ? "90deg" : "0deg" }],
                transitionProperty: "transform",
                transitionDuration: motion.duration(300),
              }}
            >
              <SymbolView
                name="chevron.right"
                size={10}
                weight="semibold"
                tintColorClassName="accent-foreground-muted"
              />
            </Animated.View>
          ) : null}
        </View>
        {trailing(row, excluded)}
      </>
    );
    const rowClass = "flex-row items-center gap-[8px]";
    const summary = `${name}, ${format(row.value)}, ${excluded ? excludedLabel : formatPercent(row.share)}`;
    if (row.opens) {
      return (
        <Pressable
          key={band.key}
          accessibilityRole="button"
          accessibilityLabel={summary}
          accessibilityState={{ expanded: row.expanded }}
          onPress={() => onToggleParent(band.key)}
          className={cn(rowClass, "active:opacity-60")}
          style={{ height: GROUP_ROW_HEIGHT }}
        >
          {content}
        </Pressable>
      );
    }
    if (rowExtras?.onToggle !== undefined) {
      return (
        <Pressable
          key={band.key}
          accessibilityRole="switch"
          accessibilityLabel={summary}
          accessibilityState={{ checked: !excluded }}
          onPress={rowExtras.onToggle}
          className={cn(rowClass, "active:opacity-60")}
          style={{ height: GROUP_ROW_HEIGHT }}
        >
          {content}
        </Pressable>
      );
    }
    return (
      <View
        key={band.key}
        accessible
        accessibilityLabel={summary}
        className={rowClass}
        style={{ height: GROUP_ROW_HEIGHT }}
      >
        {content}
      </View>
    );
  };

  const childRow = (row: BreakdownRow) => {
    const { band } = row;
    const name = label(band);
    const rise = row.childIndex === 0 ? BRANCH_RISE : 0;
    return (
      <Animated.View
        key={band.key}
        entering={motion.rowEnter(row.childIndex)}
        accessible
        accessibilityLabel={`${name}, ${format(row.value)}, ${formatPercent(row.share)}`}
        className="flex-row items-center gap-[8px]"
        style={{ height: CHILD_ROW_HEIGHT }}
      >
        {/* The tree: a trunk down from the parent's swatch, and a branch that turns into each row. */}
        <View className="w-[8px] self-stretch">
          {row.lastChild ? null : (
            <View
              className="absolute bottom-0 left-[3.5px] w-px"
              style={{ top: -rise, backgroundColor: ink.tree }}
            />
          )}
          <View
            className="absolute left-[3.5px] -right-[6px] rounded-bl-[6px] border-b border-l"
            style={{ top: -rise, bottom: CHILD_ROW_HEIGHT / 2 - 0.5, borderColor: ink.tree }}
          />
        </View>
        <View className="min-w-0 flex-1 flex-row items-center gap-[6px] pl-[2px]">
          <View className="size-[6px] rounded-[2px]" style={{ backgroundColor: band.color }} />
          <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
            {name}
          </Text>
        </View>
        {trailing(row, false)}
      </Animated.View>
    );
  };

  return (
    <View
      accessibilityLabel={title}
      className="rounded-[12px] border border-border border-continuous bg-card px-[14px] pt-[14px]"
      // Rows centre their text in their own height, so the card adds only what evens the foot out.
      style={{ paddingBottom: lastRow?.kind === "child" ? 8 : 1 }}
    >
      <UsageShareBar
        bands={breakdownBarBands(model, {
          open: true,
          openParents,
          excluded: (group) => extras?.[group.key]?.excluded === true,
          paint: ink.paint,
        })}
        metric={metric}
      />
      <View>{rows.map((row) => (row.kind === "group" ? groupRow(row) : childRow(row)))}</View>
      {footer === undefined ? null : (
        <Animated.View style={figureDim} className="pb-[13px] pt-[2px]">
          {footer}
        </Animated.View>
      )}
    </View>
  );
}
