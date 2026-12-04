import type { BoxModel, UsageBreakdown } from "@t3tools/client-runtime/usage-breakdowns";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { UsageBreakdownCard, type BreakdownRowExtras } from "./UsageBreakdownCard";
import { useUsageInk } from "./usageInk";

const TAB_LABELS = {
  provider: msg("Provider", { $context: "usage breakdown tab: usage by provider" }),
  device: msg("Device", { $context: "usage breakdown tab: usage by device" }),
  process: msg("Process", { $context: "usage breakdown tab: usage by process" }),
  work: msg("Work", { $context: "usage breakdown tab: usage by kind of work" }),
  type: msg("Direction", { $context: "usage breakdown tab: input or output tokens" }),
  speed: msg("Speed", { $context: "usage breakdown tab: cost by model speed" }),
} as const satisfies Record<UsageBreakdown, string>;

/** Each tab's touch area; its pill is shorter, so the strip stays light. */
const TAB_HEIGHT = 36;

/**
 * The page's breakdowns as tabs over one card: the open tab is how the chart splits its bars, and
 * the card lists that breakdown's rows.
 */
export function UsageBreakdownTabs({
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
  /** The breakdowns to offer, in page order. */
  readonly kinds: readonly UsageBreakdown[];
  readonly open: UsageBreakdown;
  readonly models: Readonly<Record<UsageBreakdown, BoxModel>>;
  /** A breakdown's translated title, read out for its tab and card. */
  readonly titleOf: (kind: UsageBreakdown) => string;
  readonly metric: "cost" | "tokens";
  readonly total: number;
  readonly format: (value: number) => string;
  readonly openParentsOf: (kind: UsageBreakdown) => ReadonlySet<string>;
  readonly onToggleParent: (kind: UsageBreakdown, group: string) => void;
  readonly onOpen: (kind: UsageBreakdown) => void;
  /** A breakdown's row extras, by row; the provider breakdown's marks and mutes. */
  readonly extras: Readonly<
    Partial<Record<UsageBreakdown, Readonly<Record<string, BreakdownRowExtras>>>>
  >;
  /** A line under a breakdown's rows. */
  readonly footers: Readonly<Partial<Record<UsageBreakdown, ReactNode>>>;
  readonly dimmed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const ink = useUsageInk();
  const rowExtras = extras[open];
  const footer = footers[open];
  return (
    <View className="gap-[6px]">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        accessibilityLabel={gt("Usage breakdown")}
        contentContainerClassName="gap-[2px]"
      >
        {kinds.map((kind) => {
          const active = kind === open;
          return (
            <Pressable
              key={kind}
              accessibilityRole="tab"
              accessibilityLabel={titleOf(kind)}
              accessibilityState={{ selected: active }}
              onPress={() => onOpen(kind)}
              className="justify-center active:opacity-70"
              style={{ height: TAB_HEIGHT }}
            >
              <View
                className="h-[28px] justify-center rounded-full px-[10px]"
                style={active ? { backgroundColor: ink.track } : undefined}
              >
                <Text
                  numberOfLines={1}
                  className={
                    active
                      ? "text-sm font-t3-medium text-foreground"
                      : "text-sm font-t3-medium text-foreground-muted"
                  }
                >
                  {m(TAB_LABELS[kind])}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      <UsageBreakdownCard
        key={open}
        model={models[open]}
        title={titleOf(open)}
        metric={metric}
        total={total}
        format={format}
        openParents={openParentsOf(open)}
        onToggleParent={(group) => onToggleParent(open, group)}
        dimmed={dimmed}
        {...(rowExtras === undefined ? {} : { extras: rowExtras })}
        {...(footer === undefined ? {} : { footer })}
      />
    </View>
  );
}
