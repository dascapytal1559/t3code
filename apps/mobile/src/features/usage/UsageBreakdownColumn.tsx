import type { BoxModel, UsageBreakdown } from "@t3tools/client-runtime/usage-breakdowns";
import type { ReactNode } from "react";
import { Pressable } from "react-native";
import Animated from "react-native-reanimated";

import { UsageBreakdownCard, type BreakdownRowExtras } from "./UsageBreakdownCard";
import { breakdownBarBands } from "./usageBreakdownRows";
import { useUsageInk } from "./usageInk";
import { useUsageMotion } from "./usageMotion";
import { SHARE_BAR_HEIGHT, UsageShareBar } from "./UsageShareBar";

/** A folded bar's touch area. Stacked, they set the bars this far apart less the bar itself. */
const FOLDED_HEIGHT = 44;
/** The open card sits as far from the bars around it as the bars sit from each other. */
const CARD_MARGIN = (FOLDED_HEIGHT - SHARE_BAR_HEIGHT) / 2;

const NO_PARENTS: ReadonlySet<string> = new Set();

/**
 * The page's breakdowns, as the desktop stacks them: the chart's split is an open card, and every
 * other breakdown a bare colour bar that opens when tapped.
 */
export function UsageBreakdownColumn({
  kinds,
  open,
  models,
  titleOf,
  metric,
  total,
  format,
  openParentsOf,
  onToggleParent,
  onOpen,
  extras,
  footers,
  dimmed,
}: {
  /** The boxes to show, in page order. */
  readonly kinds: readonly UsageBreakdown[];
  readonly open: UsageBreakdown;
  readonly models: Readonly<Record<UsageBreakdown, BoxModel>>;
  /** A box's translated title, read out for its bar or card. */
  readonly titleOf: (kind: UsageBreakdown) => string;
  readonly metric: "cost" | "tokens";
  readonly total: number;
  readonly format: (value: number) => string;
  readonly openParentsOf: (kind: UsageBreakdown) => ReadonlySet<string>;
  readonly onToggleParent: (kind: UsageBreakdown, group: string) => void;
  readonly onOpen: (kind: UsageBreakdown) => void;
  /** A box's row extras, by row; the provider box's marks and mutes. */
  readonly extras: Readonly<
    Partial<Record<UsageBreakdown, Readonly<Record<string, BreakdownRowExtras>>>>
  >;
  /** A line under a box's rows. */
  readonly footers: Readonly<Partial<Record<UsageBreakdown, ReactNode>>>;
  readonly dimmed: boolean;
}) {
  const ink = useUsageInk();
  const motion = useUsageMotion();
  return (
    <>
      {kinds.map((kind, index) => {
        const rowExtras = extras[kind];
        const footer = footers[kind];
        const title = titleOf(kind);
        if (kind === open) {
          return (
            <Animated.View
              key={kind}
              layout={motion.boxLayout}
              style={{
                marginTop: index === 0 ? 0 : CARD_MARGIN,
                marginBottom: index === kinds.length - 1 ? 0 : CARD_MARGIN,
              }}
            >
              <Animated.View entering={motion.cardEnter}>
                <UsageBreakdownCard
                  model={models[kind]}
                  title={title}
                  metric={metric}
                  total={total}
                  format={format}
                  openParents={openParentsOf(kind)}
                  onToggleParent={(group) => onToggleParent(kind, group)}
                  dimmed={dimmed}
                  {...(rowExtras === undefined ? {} : { extras: rowExtras })}
                  {...(footer === undefined ? {} : { footer })}
                />
              </Animated.View>
            </Animated.View>
          );
        }
        return (
          <Animated.View key={kind} layout={motion.boxLayout}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={title}
              accessibilityState={{ expanded: false }}
              onPress={() => onOpen(kind)}
              className="justify-center"
              style={{ height: FOLDED_HEIGHT }}
            >
              {({ pressed }) => (
                // The bar squeezes under the finger, as the desktop's does under the pointer.
                <Animated.View
                  style={{
                    transform: [{ scaleY: pressed ? 0.5 : 1 }],
                    transitionProperty: "transform",
                    transitionDuration: motion.duration(200),
                  }}
                >
                  <UsageShareBar
                    bands={breakdownBarBands(models[kind], {
                      open: false,
                      openParents: NO_PARENTS,
                      excluded: (group) => rowExtras?.[group.key]?.excluded === true,
                      paint: ink.paint,
                    })}
                    metric={metric}
                  />
                </Animated.View>
              )}
            </Pressable>
          </Animated.View>
        );
      })}
    </>
  );
}
