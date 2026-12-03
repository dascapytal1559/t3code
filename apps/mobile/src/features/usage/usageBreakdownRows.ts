import {
  openedBarBands,
  opensIntoChildren,
  type BoxBand,
  type BoxGroup,
  type BoxModel,
  type PaintUsageSplit,
} from "@t3tools/client-runtime/usage-breakdowns";
import { emphasisPositions } from "@t3tools/client-runtime/usage-emphasis";

const valueOf = (band: BoxBand, metric: "cost" | "tokens") =>
  metric === "cost" ? band.costUsd : band.totalTokens;

export interface BreakdownRow {
  readonly band: BoxBand;
  /** A parent's row, or one of an opened parent's children. */
  readonly kind: "group" | "child";
  /** A group that opens into children, and whether it is open now. */
  readonly opens: boolean;
  readonly expanded: boolean;
  /** A child's place among its siblings, for the tree drawn beside it. */
  readonly childIndex: number;
  readonly lastChild: boolean;
  readonly value: number;
  /** Where its figure sits between the box's smallest (0) and largest (1). */
  readonly emphasis: number;
  /** Its share of the window's total. */
  readonly share: number;
}

/** The open card's rows, in order: every group, each opened parent followed by its children. */
export function breakdownRows(
  model: BoxModel,
  openParents: ReadonlySet<string>,
  metric: "cost" | "tokens",
  total: number,
): readonly BreakdownRow[] {
  // Every band ranks on one scale, shown or not, so opening a parent recolours nothing.
  const bands = model.groups.flatMap((group) => [group, ...group.children]);
  const positions = emphasisPositions(bands.map((band) => valueOf(band, metric)));
  const emphasisOf = (band: BoxBand) => positions[bands.indexOf(band)] ?? 1;
  const row = (
    band: BoxBand,
    place: Pick<BreakdownRow, "kind" | "opens" | "expanded" | "childIndex" | "lastChild">,
  ): BreakdownRow => {
    const value = valueOf(band, metric);
    return {
      band,
      ...place,
      value,
      emphasis: emphasisOf(band),
      share: total === 0 ? 0 : value / total,
    };
  };
  return model.groups.flatMap((group) => {
    const opens = opensIntoChildren(group);
    const expanded = opens && openParents.has(group.key);
    const children = expanded ? group.children : [];
    return [
      row(group, { kind: "group", opens, expanded, childIndex: 0, lastChild: false }),
      ...children.map((child, index) =>
        row(child, {
          kind: "child",
          opens: false,
          expanded: false,
          childIndex: index,
          lastChild: index === children.length - 1,
        }),
      ),
    ];
  });
}

/**
 * A box's share bar: its groups without those left out of the totals. The open card's bar splits
 * each opened parent into its children; a folded bar keeps every parent whole.
 */
export function breakdownBarBands(
  model: BoxModel,
  {
    open,
    openParents,
    excluded,
    paint,
  }: {
    readonly open: boolean;
    readonly openParents: ReadonlySet<string>;
    readonly excluded: (group: BoxGroup) => boolean;
    readonly paint: PaintUsageSplit;
  },
): readonly BoxBand[] {
  return model.groups
    .filter((group) => !excluded(group))
    .flatMap((group) =>
      open && openParents.has(group.key) && opensIntoChildren(group)
        ? openedBarBands(group, paint)
        : [group],
    );
}

/** A band under this share of the bar would be a sliver under a pixel; the rows still list it. */
const SLIVER = 0.002;

/** What a share bar draws: the bands wide enough to show, each sized by its value. */
export function shareBarSegments(bands: readonly BoxBand[], metric: "cost" | "tokens") {
  const total = bands.reduce((sum, band) => sum + valueOf(band, metric), 0);
  return bands.flatMap((band) => {
    const value = valueOf(band, metric);
    return total > 0 && value > total * SLIVER ? [{ key: band.key, color: band.color, value }] : [];
  });
}
