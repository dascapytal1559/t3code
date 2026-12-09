import {
  NO_PROJECT_WORK_MEMBER,
  type UsageProcessBand,
  type UsageProviderKind,
} from "@t3tools/contracts";
import {
  OTHER_WORK,
  usageMemberBands,
  usageSplitBands,
  type MergedDeviceBand,
  type MergedUsage,
  type SplitAmount,
  type UsageSpeedBand,
  type UsageTypeBand,
} from "@t3tools/shared/usageMerge";
import { mFallback, msg, type M, type Msg } from "gt-i18n";

import {
  DEVICE_SPLIT_COLORS,
  OTHER_WORK_COLOR,
  PROCESS_SPLIT_COLORS,
  usageSplitColorOfHex,
  workGroupColors,
  type UsageSplitColor,
} from "./usageSplitPalette.ts";

/** The Usage page's breakdowns, in page order; the open one is the chart's split. */
export type UsageBreakdown = "provider" | "device" | "process" | "work" | "type" | "speed";
export const BREAKDOWN_ORDER: readonly UsageBreakdown[] = [
  "provider",
  "work",
  "device",
  "process",
  "type",
  "speed",
];

/** A split colour as the client draws it: CSS on web, hex on mobile. */
export type PaintUsageSplit = (color: UsageSplitColor) => string;

/**
 * The boxes a view shows, in page order. Speed is cost only, since usage prices each speed but does
 * not count its tokens, and shows only when some usage ran faster than standard.
 */
export function shownBreakdowns(
  metric: "cost" | "tokens",
  fasterCostUsd: number,
): readonly UsageBreakdown[] {
  return BREAKDOWN_ORDER.filter(
    (kind) => kind !== "speed" || (metric === "cost" && fasterCostUsd > 0),
  );
}

export function breakdownTitle(metric: "cost" | "tokens", kind: UsageBreakdown): string {
  return kind === "speed" ? COST_BY_SPEED : BREAKDOWN_TITLES[metric][kind];
}

const COST_BY_SPEED = msg("Cost by speed");

const BREAKDOWN_TITLES = {
  tokens: {
    provider: msg("Tokens by provider"),
    device: msg("Tokens by device"),
    process: msg("Tokens by process"),
    work: msg("Tokens by kind of work"),
    type: msg("Tokens by direction"),
  },
  cost: {
    provider: msg("Cost by provider"),
    device: msg("Cost by device"),
    process: msg("Cost by process"),
    work: msg("Cost by kind of work"),
    type: msg("Cost by direction"),
  },
} as const satisfies Record<"tokens" | "cost", Record<Exclude<UsageBreakdown, "speed">, string>>;

/** The caption of a chart's table for screen readers, as a message. */
export function usageChartCaption(
  metric: "cost" | "tokens",
  resolution: "day" | "hour",
  split: UsageBreakdown,
): string {
  const hourly = resolution === "hour";
  const tokens = metric === "tokens";
  switch (split) {
    case "provider":
      return hourly
        ? tokens
          ? msg("Hourly processed tokens by provider")
          : msg("Hourly cost by provider")
        : tokens
          ? msg("Daily processed tokens by provider")
          : msg("Daily cost by provider");
    case "device":
      return hourly
        ? tokens
          ? msg("Hourly processed tokens by device")
          : msg("Hourly cost by device")
        : tokens
          ? msg("Daily processed tokens by device")
          : msg("Daily cost by device");
    case "process":
      return hourly
        ? tokens
          ? msg("Hourly processed tokens by process")
          : msg("Hourly cost by process")
        : tokens
          ? msg("Daily processed tokens by process")
          : msg("Daily cost by process");
    case "work":
      return hourly
        ? tokens
          ? msg("Hourly processed tokens by kind of work")
          : msg("Hourly cost by kind of work")
        : tokens
          ? msg("Daily processed tokens by kind of work")
          : msg("Daily cost by kind of work");
    case "type":
      return hourly
        ? tokens
          ? msg("Hourly processed tokens by direction")
          : msg("Hourly cost by direction")
        : tokens
          ? msg("Daily processed tokens by direction")
          : msg("Daily cost by direction");
    // Speed splits cost only.
    case "speed":
      return hourly ? msg("Hourly cost by speed") : msg("Daily cost by speed");
  }
}

/** One row of a box: a leaf band, or a parent's child. `label` is a message unless `named`. */
export interface BoxBand {
  readonly key: string;
  readonly label: string | Msg;
  readonly named: boolean;
  readonly color: string;
  readonly totalTokens: number;
  readonly costUsd: number;
}

/** A band's text: a name as given, or its message in the reader's language. */
export function boxBandLabel(band: BoxBand, resolve: M): string {
  return band.named && typeof band.label === "string" ? band.label : resolve(band.label);
}

/** A parent row: a band of its own, and the children it opens into. */
export interface BoxGroup extends BoxBand {
  readonly children: readonly BoxBand[];
  /** What the members this parent hides add up to: in no row, but in the parent's bar. */
  readonly remainder?: SplitAmount;
}

export interface BoxModel {
  readonly kind: UsageBreakdown;
  /** Rows in card order, largest first. A box with no group that has children is flat. */
  readonly groups: readonly BoxGroup[];
  /** A group's or child's value in one day or hour; keys as the groups and children carry them. */
  readonly valueAt: (period: string, key: string, metric: "cost" | "tokens") => number;
  /** The kind-of-work box's shared usage its rows carry; absent when none was spread. */
  readonly spread?: WorkSpread;
}

/** Shared usage spread over the groups that are not shared, by each period's ratio of theirs. */
export interface WorkSpread extends SplitAmount {
  /** The kinds of work spread, as rows name them: a group's name, or Other. */
  readonly from: readonly (string | Msg)[];
  /** The groups it was spread over, in card order. */
  readonly over: readonly string[];
  readonly hourly: boolean;
}

/**
 * The line under the kind-of-work card that says how much shared usage its rows carry, so usage
 * no group placed never hides in them; `amount` is that, written by the box's metric.
 */
export function workSpreadLine(spread: WorkSpread, amount: string, resolve: M = mFallback): string {
  const groups = spread.from
    .map((name) => (typeof name === "string" ? name : resolve(name)))
    .join(", ");
  const ratio = spread.over.join(" : ");
  return resolve(
    spread.hourly
      ? msg`Includes ${{ amount }} from ${{ groups }}, split by each hour's ${{ ratio }}`
      : msg`Includes ${{ amount }} from ${{ groups }}, split by each day's ${{ ratio }}`,
  );
}

const ink = (percent: number): UsageSplitColor => ({ ink: percent });

const DEVICE_GROUPS = [
  {
    key: "phone",
    label: msg({ context: "device a usage origin traces to" })`Phone`,
    color: DEVICE_SPLIT_COLORS.phone,
    children: [
      {
        key: "phoneOrchestrated",
        label: msg({ context: "usage sent by an agent for a person's prompt" })`Orchestrated`,
        color: DEVICE_SPLIT_COLORS.phoneOrchestrated,
      },
      {
        key: "phoneDirect",
        label: msg({ context: "usage from a prompt a person typed" })`Direct`,
        color: DEVICE_SPLIT_COLORS.phoneDirect,
      },
    ],
  },
  {
    key: "computer",
    label: msg({ context: "device a usage origin traces to" })`Computer`,
    color: DEVICE_SPLIT_COLORS.computer,
    children: [
      {
        key: "computerDirect",
        label: msg({ context: "usage from a prompt a person typed" })`Direct`,
        color: DEVICE_SPLIT_COLORS.computerDirect,
      },
      {
        key: "computerOrchestrated",
        label: msg({ context: "usage sent by an agent for a person's prompt" })`Orchestrated`,
        color: DEVICE_SPLIT_COLORS.computerOrchestrated,
      },
    ],
  },
] as const satisfies readonly {
  key: string;
  label: string | Msg;
  color: UsageSplitColor;
  children: readonly { key: MergedDeviceBand; label: string | Msg; color: UsageSplitColor }[];
}[];

const PROCESSES: readonly { key: UsageProcessBand; label: string | Msg; color: UsageSplitColor }[] =
  [
    {
      key: "journal",
      label: msg({
        context: "usage process: filing voice journals and their items' work",
      })`Journal`,
      color: PROCESS_SPLIT_COLORS.journal,
    },
    {
      key: "routines",
      label: msg({ context: "usage process: upkeep such as the bedtime routine" })`Routines`,
      color: PROCESS_SPLIT_COLORS.routines,
    },
    {
      key: "incident",
      label: msg({
        context: "usage process: handling production alerts and the fixes patched for them",
      })`Incidents`,
      color: PROCESS_SPLIT_COLORS.incident,
    },
    {
      key: "other",
      label: msg({ context: "usage process: usage that is neither journal nor routine" })`Direct`,
      color: PROCESS_SPLIT_COLORS.other,
    },
  ];

export const OTHER_WORK_LABEL = msg({ context: "usage kind of work: usage in no group" })`Other`;

const NO_PROJECT_LABEL = msg({
  context: "usage kind of work member: the default group's usage in no project",
})`No project`;

// What goes in opens into its token types; cost no category accounts for is Other.
const INPUT_TYPES: readonly { key: UsageTypeBand; label: string | Msg; color: UsageSplitColor }[] =
  [
    { key: "cacheRead", label: msg("Cache read"), color: ink(30) },
    { key: "cacheWrite", label: msg("Cache write"), color: ink(72) },
    {
      key: "input",
      label: msg({ context: "usage input tokens not read from cache" })`Uncached`,
      color: ink(60),
    },
  ];
const INPUT = { key: "in", label: msg("Input"), color: ink(44) };
const OUTPUT = { key: "output", label: msg("Output"), color: ink(100) };
const OTHER_TYPE = { key: "other", label: msg("Other"), color: ink(20) };

const SPEEDS: readonly { key: UsageSpeedBand; label: string | Msg; color: UsageSplitColor }[] = [
  { key: "standard", label: msg({ context: "model speed tier" })`Standard`, color: ink(34) },
  { key: "fast", label: msg({ context: "model speed tier" })`Fast`, color: ink(66) },
  { key: "ultrafast", label: msg({ context: "model speed tier" })`Ultrafast`, color: ink(100) },
];

const value = (band: { totalTokens: number; costUsd: number }, metric: "cost" | "tokens") =>
  metric === "cost" ? band.costUsd : band.totalTokens;

const leaf = (band: BoxBand): BoxGroup => ({ ...band, children: [] });

/**
 * A kind of work's member rows: the members it shows, and what the rest add up to. That has no
 * row, but the parent's bar keeps it. A group that shows none opens into nothing, and stays one row.
 */
export function foldMembers<M extends { readonly hidden?: boolean | undefined } & SplitAmount>(
  members: readonly M[],
): { readonly shown: readonly M[]; readonly remainder: SplitAmount | null } {
  const shown = members.filter((member) => member.hidden !== true);
  const hidden = members.filter((member) => member.hidden === true);
  const remainder = {
    totalTokens: hidden.reduce((sum, member) => sum + member.totalTokens, 0),
    costUsd: hidden.reduce((sum, member) => sum + member.costUsd, 0),
  };
  return {
    shown: shown.length === 0 ? [] : shown,
    remainder: shown.length === 0 || hidden.length === 0 ? null : remainder,
  };
}

const HIDDEN_MEMBERS_LABEL = msg({
  context: "usage of a kind of work's members hidden in its settings",
})`Hidden`;

const remainderKey = (groupKey: string) => `remainder:${groupKey}`;

/**
 * An opened parent's bands, in the share bar and the chart alike: its children, then what its
 * hidden members add up to as a grey Hidden band, so both still add up to the parent.
 */
export function openedBarBands(group: BoxGroup, paint: PaintUsageSplit): readonly BoxBand[] {
  return group.remainder === undefined
    ? group.children
    : [
        ...group.children,
        {
          key: remainderKey(group.key),
          label: HIDDEN_MEMBERS_LABEL,
          named: false,
          color: paint(OTHER_WORK_COLOR),
          ...group.remainder,
        },
      ];
}

/** Largest first by the metric, rows and each parent's children alike; ties keep their order. */
function largestFirst(groups: readonly BoxGroup[], metric: "cost" | "tokens"): BoxGroup[] {
  // Hermes lacks toSorted.
  const ranked = <B extends BoxBand>(bands: readonly B[]) =>
    [...bands].sort((a, b) => value(b, metric) - value(a, metric));
  return ranked(groups).map((group) => ({ ...group, children: ranked(group.children) }));
}

/** The device box: phone and computer, each opening into prompts typed there and sent by agents. */
export function deviceBox(
  usage: MergedUsage,
  metric: "cost" | "tokens",
  hourly: boolean,
  paint: PaintUsageSplit,
): BoxModel {
  const split = usageSplitBands(usage, "device", metric, hourly);
  const amountOf = (key: string) => {
    const band = split.bands.find((entry) => entry.key === key);
    return { totalTokens: band?.totalTokens ?? 0, costUsd: band?.costUsd ?? 0 };
  };
  const groups = DEVICE_GROUPS.map((group): BoxGroup => {
    const children = group.children.map((child) => ({
      key: child.key,
      label: child.label,
      named: false,
      color: paint(child.color),
      ...amountOf(child.key),
    }));
    return {
      key: group.key,
      label: group.label,
      named: false,
      color: paint(group.color),
      totalTokens: children.reduce((sum, child) => sum + child.totalTokens, 0),
      costUsd: children.reduce((sum, child) => sum + child.costUsd, 0),
      children: children.filter((child) => child.totalTokens > 0 || child.costUsd > 0),
    };
  }).filter((group) => group.totalTokens > 0 || group.costUsd > 0);
  const childrenOf = new Map<string, readonly string[]>(
    DEVICE_GROUPS.map((group) => [group.key, group.children.map((child) => child.key)]),
  );
  return {
    kind: "device",
    groups: largestFirst(groups, metric),
    valueAt: (period, key, by) => {
      const children = childrenOf.get(key);
      return children === undefined
        ? split.valueAt(period, key, by)
        : children.reduce((sum, child) => sum + split.valueAt(period, child, by), 0);
    },
  };
}

/** The process box: journal, routines, incidents and direct. */
export function processBox(
  usage: MergedUsage,
  metric: "cost" | "tokens",
  hourly: boolean,
  paint: PaintUsageSplit,
): BoxModel {
  const split = usageSplitBands(usage, "process", metric, hourly);
  const groups = PROCESSES.map((process) => {
    const band = split.bands.find((entry) => entry.key === process.key);
    return leaf({
      key: process.key,
      label: process.label,
      named: false,
      color: paint(process.color),
      totalTokens: band?.totalTokens ?? 0,
      costUsd: band?.costUsd ?? 0,
    });
  }).filter((group) => group.totalTokens > 0 || group.costUsd > 0);
  return { kind: "process", groups: largestFirst(groups, metric), valueAt: split.valueAt };
}

/**
 * The kind-of-work box: groups, Other among them, each opening into the members its settings show.
 */
export function workBox(
  usage: MergedUsage,
  metric: "cost" | "tokens",
  hourly: boolean,
  paint: PaintUsageSplit,
): BoxModel {
  const split = usageSplitBands(usage, "work", metric, hourly);
  const memberSplits = new Map<string, ReturnType<typeof usageMemberBands>>();
  // Each opened group's Hidden band, read as the sum of the members it stands for.
  const remainders = new Map<
    string,
    { readonly split: ReturnType<typeof usageMemberBands>; readonly keys: readonly string[] }
  >();
  const groups = split.bands.map((band): BoxGroup => {
    const palette = band.groupIndex === null ? null : workGroupColors(band.groupIndex, band.color);
    const members =
      band.key === OTHER_WORK ? null : usageMemberBands(usage, band.key, metric, hourly);
    if (members !== null) memberSplits.set(band.key, members);
    const folded = foldMembers(members?.members ?? []);
    if (members !== null && folded.remainder !== null) {
      remainders.set(remainderKey(band.key), {
        split: members,
        keys: members.members.filter((member) => member.hidden === true).map(({ key }) => key),
      });
    }
    return {
      key: band.key,
      label: band.key === OTHER_WORK ? OTHER_WORK_LABEL : band.key,
      named: band.key !== OTHER_WORK,
      color: paint(palette === null ? OTHER_WORK_COLOR : palette.color),
      totalTokens: band.totalTokens,
      costUsd: band.costUsd,
      ...(folded.remainder === null ? {} : { remainder: folded.remainder }),
      children: folded.shown.map((member, index) => ({
        key: member.key,
        label: member.key === NO_PROJECT_WORK_MEMBER ? NO_PROJECT_LABEL : member.name,
        named: member.key !== NO_PROJECT_WORK_MEMBER,
        // Members past the palette's three repeat its hues; the group's members are few.
        color: paint(
          member.color === undefined
            ? palette === null
              ? OTHER_WORK_COLOR
              : palette.members[index % palette.members.length]!
            : usageSplitColorOfHex(member.color),
        ),
        totalTokens: member.totalTokens,
        costUsd: member.costUsd,
      })),
    };
  });
  const ranked = largestFirst(groups, metric);
  const spread =
    split.spread.length === 0 || value(split.spreadAmount, metric) <= 0
      ? undefined
      : {
          ...split.spreadAmount,
          from: split.spread.map((key) => (key === OTHER_WORK ? OTHER_WORK_LABEL : key)),
          over: ranked.flatMap((group) => (group.key === OTHER_WORK ? [] : [group.key])),
          hourly,
        };
  return {
    kind: "work",
    groups: ranked,
    ...(spread === undefined ? {} : { spread }),
    valueAt: (period, key, by) => {
      if (split.bands.some((band) => band.key === key)) return split.valueAt(period, key, by);
      const remainder = remainders.get(key);
      if (remainder !== undefined) {
        return remainder.keys.reduce(
          (sum, member) => sum + remainder.split.valueAt(period, member, by),
          0,
        );
      }
      for (const members of memberSplits.values()) {
        if (members.members.some((member) => member.key === key)) {
          return members.valueAt(period, key, by);
        }
      }
      return 0;
    },
  };
}

/**
 * The direction box: what goes in, opening into its token types, and output; cost no priced
 * category accounts for is Other.
 */
export function typeBox(
  usage: MergedUsage,
  metric: "cost" | "tokens",
  hourly: boolean,
  paint: PaintUsageSplit,
): BoxModel {
  const split = usageSplitBands(usage, "type", metric, hourly);
  const amountOf = (key: string) => {
    const band = split.bands.find((entry) => entry.key === key);
    return { totalTokens: band?.totalTokens ?? 0, costUsd: band?.costUsd ?? 0 };
  };
  const band = (type: { key: string; label: string | Msg; color: UsageSplitColor }) => ({
    key: type.key,
    label: type.label,
    named: false,
    color: paint(type.color),
  });
  const children = INPUT_TYPES.map((type) => ({ ...band(type), ...amountOf(type.key) })).filter(
    (child) => value(child, metric) > 0,
  );
  const input: BoxGroup = {
    ...band(INPUT),
    totalTokens: children.reduce((sum, child) => sum + child.totalTokens, 0),
    costUsd: children.reduce((sum, child) => sum + child.costUsd, 0),
    children,
  };
  const groups = [
    input,
    leaf({ ...band(OUTPUT), ...amountOf(OUTPUT.key) }),
    leaf({ ...band(OTHER_TYPE), ...amountOf(OTHER_TYPE.key) }),
  ].filter((group) => value(group, metric) > 0);
  const inputKeys = INPUT_TYPES.map((type) => type.key);
  return {
    kind: "type",
    groups: largestFirst(groups, metric),
    valueAt: (period, key, by) =>
      key === INPUT.key
        ? inputKeys.reduce((sum, child) => sum + split.valueAt(period, child, by), 0)
        : split.valueAt(period, key, by),
  };
}

/** The speed box: standard, fast and ultrafast, by cost. */
export function speedBox(usage: MergedUsage, hourly: boolean, paint: PaintUsageSplit): BoxModel {
  const split = usageSplitBands(usage, "speed", "cost", hourly);
  const groups = SPEEDS.flatMap((speed) => {
    const band = split.bands.find((entry) => entry.key === speed.key);
    return band === undefined || band.costUsd <= 0
      ? []
      : [
          leaf({
            key: speed.key,
            label: speed.label,
            named: false,
            color: paint(speed.color),
            totalTokens: band.totalTokens,
            costUsd: band.costUsd,
          }),
        ];
  });
  return { kind: "speed", groups: largestFirst(groups, "cost"), valueAt: split.valueAt };
}

/** The provider box: one row per provider, in the order given. */
export function providerBox(
  providers: readonly {
    readonly provider: UsageProviderKind;
    readonly label: string;
    readonly color: string;
    readonly totalTokens: number;
    readonly costUsd: number;
  }[],
  valueAt: BoxModel["valueAt"],
): BoxModel {
  return {
    kind: "provider",
    groups: providers.map(({ provider, ...band }) => leaf({ key: provider, named: true, ...band })),
    valueAt,
  };
}

/** Whether a parent opens: it has children of its own. */
export const opensIntoChildren = (group: BoxGroup) => group.children.length > 0;

/**
 * What the chart draws for a box, top band first as the card lists them: every row, with each
 * opened parent replaced by its bands, so the chart totals what the rows and headline do.
 */
export function chartBands(
  box: BoxModel,
  open: ReadonlySet<string>,
  paint: PaintUsageSplit,
): readonly BoxBand[] {
  return box.groups.flatMap((group) =>
    open.has(group.key) && opensIntoChildren(group) ? openedBarBands(group, paint) : [group],
  );
}

/**
 * The groups a breakdown draws below the centre line of a mirror chart, or null for a stacked one:
 * device and kind of work mirror when they split in two, the larger part above; process keeps
 * direct above and the processes below; type keeps what goes in above and output below.
 */
function lowerGroups(model: BoxModel): readonly BoxGroup[] | null {
  if (model.kind === "device" || model.kind === "work") {
    return model.groups.length === 2 ? [model.groups[1]!] : null;
  }
  const below =
    model.kind === "process"
      ? model.groups.filter((group) => group.key !== "other")
      : model.kind === "type"
        ? model.groups.filter((group) => group.key === "output")
        : [];
  return below.length > 0 && below.length < model.groups.length ? below : null;
}

/** The bands a mirror chart draws below its centre line, each lower group with its children. */
export function lowerBandKeys(model: BoxModel): ReadonlySet<string> | null {
  const below = lowerGroups(model);
  return below === null
    ? null
    : new Set(
        below.flatMap((group) => [
          group.key,
          ...group.children.map((child) => child.key),
          ...(group.remainder === undefined ? [] : [remainderKey(group.key)]),
        ]),
      );
}
