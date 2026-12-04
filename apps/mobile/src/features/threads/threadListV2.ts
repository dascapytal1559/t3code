import { msg } from "gt-react-native";
import {
  canSnooze,
  effectiveSnoozed,
  hasQueuedTurnStart,
  pickSnoozePreset,
  QUEUED_TURN_START_GRACE_MS,
  resolveSnoozePresets,
  snoozeWakeLabel,
  threadWokeAt,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenRunFailure,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { resolveThreadCardHeading } from "@t3tools/client-runtime/thread-card-heading";
import {
  CREW_LABEL_FAILED,
  CREW_LABEL_QUEUED,
  CREW_LABEL_TESTING,
  CREW_LABEL_WAITING_FOR_USER,
  crewCoordinatorOf,
  resolveAppCoordinatorGroup,
  resolveCrewStatusLabel,
} from "@t3tools/client-runtime/coordinator-group";
import {
  resolveThreadConnectionStatus,
  resolveThreadProviderStack,
} from "@t3tools/client-runtime/state/models";
import {
  threadSearchMatchKey,
  threadSearchSubject,
} from "@t3tools/client-runtime/state/thread-search";
import { foldSearchQuery, rankSearchItems, scoreThreadSearch } from "@t3tools/shared/paletteSearch";
import {
  createInboxReturnTracker,
  isThreadWorking,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import {
  sortActiveThreadsByOrderKey,
  resolveThreadActivityTimestamp,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import {
  isIndefiniteSnooze,
  isListedThreadLineage,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import type { MenuAction } from "@react-native-menu/menu";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { relativeTime } from "../../lib/time";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { m, type MessageResolver } from "../../i18n/messages";

import {
  applyPendingThreadOrder,
  computeThreadMoveAvailability,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";

export const threadListInboxReturns = createInboxReturnTracker();

export function resolveThreadListV2ProviderStack(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
  providers: ReadonlyArray<ThreadListProvider> | undefined,
): ReadonlyArray<ThreadListProvider> {
  if (providers === undefined) return [];
  const stack = resolveThreadProviderStack(thread).flatMap((instanceId) => {
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    return provider === undefined ? [] : [provider];
  });
  const currentInstanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  return stack.at(-1)?.instanceId === currentInstanceId ? stack : [];
}

export type ThreadListV2Status =
  | "connecting"
  | "reconnecting"
  | "offline"
  | "approval"
  | "input"
  | "request"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";
export type ThreadListV2SwipeAction = "snooze" | "unsnooze";

/**
 * Presets for a row's snooze menu, read at the list's minute instead of the
 * clock: the compiler keys a row's memo on its inputs, so a clock read inside
 * it would keep the times from the row's first render.
 */
export function resolveThreadListV2SnoozePresets(
  input: {
    readonly secondary: "snooze" | null;
    readonly now: string;
    readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<SnoozePreset> {
  return input.secondary === "snooze"
    ? resolveSnoozePresets(new Date(input.now), presetOptions(input.presets), resolve)
    : [];
}

export function resolveThreadListV2SnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  const bySettings = new Map<
    ReadonlyArray<SnoozePresetSetting> | undefined,
    ReadonlyArray<SnoozePreset>
  >();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      let presets = bySettings.get(settings);
      if (!presets) {
        presets = resolveSnoozePresets(date, presetOptions(settings), resolve);
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

function presetOptions(presets: ReadonlyArray<SnoozePresetSetting> | undefined) {
  return presets ? { presets } : {};
}

export function resolveThreadListV2SnoozeMenuSelection(input: {
  readonly event: string;
  readonly displayedPresets: ReadonlyArray<SnoozePreset>;
  readonly now: Date;
  readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
}):
  | { readonly _tag: "selected"; readonly preset: SnoozePreset }
  | { readonly _tag: "expired" }
  | { readonly _tag: "not-snooze" } {
  if (!input.event.startsWith("snooze:")) return { _tag: "not-snooze" };
  const preset = pickSnoozePreset({
    shown: input.displayedPresets,
    id: input.event.slice("snooze:".length),
    now: input.now,
    ...presetOptions(input.presets),
    resolve: m,
  });
  return preset ? { _tag: "selected", preset } : { _tag: "expired" };
}

export function resolveThreadListV2SwipeAction(input: {
  readonly snoozeSupported: boolean;
  readonly snoozable: boolean;
  readonly snoozed?: boolean;
}): ThreadListV2SwipeAction | null {
  if (input.snoozed === true) return "unsnooze";
  return input.snoozeSupported && input.snoozable ? "snooze" : null;
}

// Nested keeps iOS menus short: UIKit scrolls a taller menu, and that scroll
// cancels press-drag-release selection.
export function layoutThreadListV2RowMenuActions(
  input: {
    readonly nested: boolean;
    readonly direct: readonly MenuAction[];
    readonly reorder: readonly MenuAction[];
    readonly pin: readonly MenuAction[];
    readonly secondary: readonly MenuAction[];
  },
  resolve: MessageResolver = m,
): MenuAction[] {
  if (!input.nested) {
    return [...input.direct, ...input.reorder, ...input.pin, ...input.secondary];
  }
  return [
    ...input.direct,
    ...input.pin,
    {
      id: "more",
      title: resolve(msg("More", { $context: "menu that holds more thread actions" })),
      image: "ellipsis.circle",
      subactions: [
        ...(input.reorder.length > 1
          ? [
              {
                id: "arrange-menu",
                title: resolve(msg("Arrange", { $context: "submenu for reordering threads" })),
                image: "arrow.up.arrow.down",
                subactions: [...input.reorder],
              },
            ]
          : input.reorder),
        ...input.secondary,
      ],
    },
  ];
}

export function resolveThreadListV2SnoozeGateExpiryMs(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "latestRun"
    | "latestUserMessageAt"
    | "runtime"
  >,
  options: { readonly now: string },
): number | null {
  if (thread.hasPendingApprovals) return null;
  if (thread.pendingSubagentRequest != null) return null;
  if (!hasQueuedTurnStart(thread, options)) return null;
  const messageAtMs = Date.parse(thread.latestUserMessageAt ?? "");
  if (Number.isNaN(messageAtMs)) return null;
  return messageAtMs + QUEUED_TURN_START_GRACE_MS;
}

/** The earliest `snoozedUntil` strictly after `nowMs`, in epoch ms. */
export function nextSnoozeWakeAfter(
  threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>,
  nowMs: number,
): number | null {
  let next: number | null = null;
  for (const thread of threads) {
    if (thread.snoozedUntil == null) continue;
    const wakeAtMs = Date.parse(thread.snoozedUntil);
    if (wakeAtMs > nowMs && (next === null || wakeAtMs < next)) next = wakeAtMs;
  }
  return next;
}

// Outside search, the clock only changes list membership/order at snooze deadlines.
export function threadListV2LayoutTime(input: {
  readonly threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>;
  readonly now: string;
  readonly searchQuery: string;
}) {
  if (input.searchQuery !== "") return input.now;
  const nowMs = Date.parse(input.now);
  if (!Number.isFinite(nowMs)) return input.now;
  let previousWakeAt: number | undefined;
  let nextWakeAt: number | undefined;
  for (const thread of input.threads) {
    if (thread.snoozedUntil == null) continue;
    const wakeAt = Date.parse(thread.snoozedUntil);
    if (!Number.isFinite(wakeAt)) continue;
    if (wakeAt <= nowMs) previousWakeAt = Math.max(previousWakeAt ?? wakeAt, wakeAt);
    else nextWakeAt = Math.min(nextWakeAt ?? wakeAt, wakeAt);
  }
  return new Date(previousWakeAt ?? (nextWakeAt === undefined ? 0 : nextWakeAt - 1)).toISOString();
}

export function threadHasUnseenCompletion(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "lastVisitedAt">,
): boolean {
  const completedAt = thread.latestRun?.completedAt;
  if (!completedAt) return false;
  const status = thread.latestRun?.status;
  if (status === "interrupted" || status === "cancelled") return false;
  const completedAtMs = Date.parse(completedAt);
  if (Number.isNaN(completedAtMs)) return false;
  if (!thread.lastVisitedAt) return false;
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

export function resolveThreadListV2WokeAt(
  thread: EnvironmentThreadShell,
  options: { readonly now: string },
): string | null {
  // Older servers cannot persist an acknowledgement.
  if (thread.lastVisitedAt === undefined) return null;
  const wokeAt = threadWokeAt(thread, options);
  const wokeAtMs = Date.parse(wokeAt ?? "");
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt ?? "");
  return !Number.isNaN(wokeAtMs) && (Number.isNaN(lastVisitedAtMs) || lastVisitedAtMs < wokeAtMs)
    ? wokeAt
    : null;
}

export function resolveThreadListV2Status(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "pendingGuestMessageCount"
    | "runtime"
    | "blockedOnThreadWait"
    | "connectionPhase"
    | "pendingBackgroundTasks"
    | "remoteWorking"
  >,
): ThreadListV2Status {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return "input";
  }
  // A guest is waiting on the owner; the agent's own requests come first.
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return "request";
  }
  const connectionStatus = resolveThreadConnectionStatus(thread);
  if (connectionStatus !== null) return connectionStatus;
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) {
    return "waiting";
  }
  if (
    thread.runtime !== null &&
    ["preparing", "queued", "starting", "running", "waiting"].includes(thread.runtime.status)
  ) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.remoteWorking) return "working";
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}

/** Fork: a project's agent name heads its thread cards in place of the title and project line. */
export function resolveThreadListV2CardHeading(
  title: string,
  project: Pick<EnvironmentProject, "title" | "agentName"> | null,
) {
  return resolveThreadCardHeading({
    title,
    agentName: project?.agentName,
    projectDisplayName: project?.title ?? null,
  });
}

export function threadListV2RowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: "card" | "slim";
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
  },
  resolve: MessageResolver = m,
): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg("Woke", { $context: "thread came back from snooze" }))
        : (input.statusLabel ?? input.timeLabel);
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
    input.regeneratingTitle ? resolve(msg("regenerating title")) : null,
  ]
    .filter((part) => part !== null && part !== "")
    .join(", ");
}

/** Row status: a failure the user has already opened settles to ready, like Done. */
export function resolveThreadListV2RowStatus(
  thread: Parameters<typeof resolveThreadListV2Status>[0] &
    Pick<EnvironmentThreadShell, "latestRun" | "lastVisitedAt">,
): ThreadListV2Status {
  const status = resolveThreadListV2Status(thread);
  // A runtime failure without a failed run has nothing to date it, so it stays.
  if (status !== "failed" || thread.latestRun?.status !== "failed") return status;
  return hasUnseenRunFailure(thread) ? status : "ready";
}

function parseTimestampMs(isoDate: string): number {
  const parsed = Date.parse(isoDate);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function sortThreadsForListV2<
  T extends {
    readonly id: string;
    readonly createdAt: string;
    readonly unsettledAt?: string | null | undefined;
    readonly activeOrderKey?: string | null | undefined;
    readonly environmentId?: string | undefined;
  },
>(threads: readonly T[]): T[] {
  return sortActiveThreadsByOrderKey(threads);
}

export function getThreadListV2OrderedSection(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
}): EnvironmentThreadShell[] {
  const threads = input.threads.filter((thread) => {
    if (thread.archivedAt !== null || !isListedThreadLineage(thread.lineage)) return false;
    if (
      (input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true) &&
      effectiveSnoozed(thread, { now: input.now })
    ) {
      return false;
    }
    return (thread.pinnedAt != null) === (input.section === "pinned");
  });
  const ordered =
    input.section === "pinned"
      ? sortPinnedThreadsByOrderKey(threads)
      : sortActiveThreadsByOrderKey(threads);
  const pending =
    input.pendingOrder?.section === input.section
      ? reconcilePendingThreadOrder(input.pendingOrder, ordered)
      : null;
  return applyPendingThreadOrder(ordered, input.section, pending);
}

/** Where a card's Move up and Move down land: past the card it shows above or below it. */
export interface ThreadListV2RowMoves {
  readonly moveUpTarget: string | null;
  readonly moveDownTarget: string | null;
}

/**
 * Fork: the agent tiles sit outside the list, so a card steps past the next card the list shows
 * while the move still plans against the whole section.
 */
export function resolveThreadListV2RowMoves(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly reorderableEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly agents?: ReadonlySet<EnvironmentThreadShell>;
}): Map<string, ThreadListV2RowMoves> {
  const shown = getThreadListV2OrderedSection(input).filter(
    (thread) => input.agents?.has(thread) !== true,
  );
  const availability = computeThreadMoveAvailability({
    ordered: shown,
    allThreads: input.threads,
    section: input.section,
    reorderableEnvironmentIds: input.reorderableEnvironmentIds,
    pendingOrder: input.pendingOrder ?? null,
  });
  const keyOf = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;
  return new Map(
    shown.map((thread, index) => {
      const move = availability.get(keyOf(thread));
      const above = shown[index - 1];
      const below = shown[index + 1];
      return [
        keyOf(thread),
        {
          moveUpTarget: move?.canMoveUp === true && above !== undefined ? keyOf(above) : null,
          moveDownTarget: move?.canMoveDown === true && below !== undefined ? keyOf(below) : null,
        },
      ];
    }),
  );
}

export interface ThreadListV2Item {
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  readonly snoozed: boolean;
  readonly pinned: boolean;
  readonly wokeAt: string | null;
  readonly isLast: boolean;
  /** Fork: a coordinator's crewmate, whose card shows the coordinator's status label. */
  readonly crew?: boolean;
}

export interface ThreadListV2Layout {
  readonly items: ThreadListV2Item[];
  /** Fork: every thread the layout places, shown or on a closed shelf. */
  readonly listedCount: number;
  readonly workingCount: number;
  readonly workingShelfHeaderIndex: number | null;
  /** Fork: snoozed until a time. */
  readonly scheduledCount: number;
  readonly scheduledShelfHeaderIndex: number | null;
  /** Fork: snoozed with no wake time. */
  readonly parkedCount: number;
  readonly parkedShelfHeaderIndex: number | null;
  /** Arm a timeout here to repartition at snooze expiry rather than the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
  /** Threads listed only because their messages match the search. */
  readonly contentOnlyThreadKeys: ReadonlySet<string>;
}

export interface ThreadListV2ThreadListItem {
  readonly type: "v2-thread";
  readonly key: string;
  readonly item: ThreadListV2Item;
  readonly snoozeWakeLabelText: string | undefined;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string | undefined;
  readonly showTrailingDivider: boolean;
  /** Include queued state in item equality; outbox writes do not update thread shells. */
  readonly hasQueuedMessages: boolean;
  readonly moveUpTarget: string | null;
  readonly moveDownTarget: string | null;
}

/**
 * Fork: what a world home draws for one worker: a box that is working, waiting, or holding
 * something for the user. The three are peers; none is an alarm.
 */
export type ThreadListV2CrewState = "working" | "waiting" | "forYou";

/** Fork: an agent on the home. */
export interface ThreadListV2Agent extends ThreadListV2Item {
  /** Whether it coordinates workers, which a world home draws as a grid joined to it. */
  readonly coordinator: boolean;
  /** The agent's own box, or null while it has nothing going. */
  readonly state: ThreadListV2CrewState | null;
  /** The boxes of the workers it started, oldest first. */
  readonly crewStates: ReadonlyArray<ThreadListV2CrewState>;
}

/** Fork: how many of an agent's workers are in each state. */
export function countThreadListV2CrewStates(
  states: ReadonlyArray<ThreadListV2CrewState>,
): Readonly<Record<ThreadListV2CrewState, number>> {
  const counts = { working: 0, waiting: 0, forYou: 0 };
  for (const state of states) counts[state] += 1;
  return counts;
}

/** Fork: the agents at the top of the list, as tiles or as a world. */
export interface ThreadListV2AgentTilesListItem {
  readonly type: "v2-agent-tiles";
  readonly key: "v2-agent-tiles";
  readonly agents: ReadonlyArray<ThreadListV2Agent>;
}

/** Fork: the Workers section header, right after the agent tiles. */
export interface ThreadListV2WorkersShelfListItem {
  readonly type: "v2-workers-shelf";
  readonly key: "v2-workers-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

export interface ThreadListV2PendingListItem {
  readonly type: "v2-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider: boolean;
}

export interface ThreadListV2WorkingShelfListItem {
  readonly type: "v2-working-shelf";
  readonly key: "v2-working-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

interface SnoozeShelfListItem<Shelf extends "scheduled" | "parked"> {
  readonly type: `v2-${Shelf}-shelf`;
  readonly key: `v2-${Shelf}-shelf`;
  readonly count: number;
  readonly expanded: boolean;
  /** Include disabled state in item equality; recycled cells ignore render-closure updates. */
  readonly disabled: boolean;
}

/** Fork: Scheduled (snoozed until a time) and Parked (snoozed with no wake time). */
export type ThreadListV2SnoozeShelfListItem =
  | SnoozeShelfListItem<"scheduled">
  | SnoozeShelfListItem<"parked">;

export type ThreadListV2ListItem =
  | ThreadListV2ThreadListItem
  | ThreadListV2AgentTilesListItem
  | ThreadListV2WorkersShelfListItem
  | ThreadListV2PendingListItem
  | ThreadListV2WorkingShelfListItem
  | ThreadListV2SnoozeShelfListItem;

/** Compare rebuilt items by content so minute ticks and partition runs do not re-render every mounted row. */
export function threadListV2ListItemsAreEqual(
  previous: ThreadListV2ListItem,
  item: ThreadListV2ListItem,
): boolean {
  switch (item.type) {
    case "v2-thread":
      return (
        previous.type === "v2-thread" &&
        previous.key === item.key &&
        previous.item.thread === item.item.thread &&
        previous.item.variant === item.item.variant &&
        previous.item.snoozed === item.item.snoozed &&
        previous.item.pinned === item.item.pinned &&
        previous.item.wokeAt === item.item.wokeAt &&
        previous.item.crew === item.item.crew &&
        previous.snoozeWakeLabelText === item.snoozeWakeLabelText &&
        previous.timeLabel === item.timeLabel &&
        previous.snoozePresetMinute === item.snoozePresetMinute &&
        previous.showTrailingDivider === item.showTrailingDivider &&
        previous.hasQueuedMessages === item.hasQueuedMessages &&
        previous.moveUpTarget === item.moveUpTarget &&
        previous.moveDownTarget === item.moveDownTarget
      );
    case "v2-agent-tiles":
      return (
        previous.type === "v2-agent-tiles" &&
        previous.agents.length === item.agents.length &&
        previous.agents.every((agent, index) => {
          const next = item.agents[index];
          return (
            next !== undefined &&
            agent.thread === next.thread &&
            agent.wokeAt === next.wokeAt &&
            agent.coordinator === next.coordinator &&
            agent.state === next.state &&
            agent.crewStates.length === next.crewStates.length &&
            agent.crewStates.every((state, seat) => state === next.crewStates[seat])
          );
        })
      );
    case "v2-workers-shelf":
      return (
        previous.type === "v2-workers-shelf" &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "v2-pending":
      return (
        previous.type === "v2-pending" &&
        previous.key === item.key &&
        previous.pendingTask === item.pendingTask &&
        previous.showPendingDivider === item.showPendingDivider &&
        previous.showTrailingDivider === item.showTrailingDivider
      );
    case "v2-working-shelf":
      return (
        previous.type === "v2-working-shelf" &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "v2-scheduled-shelf":
    case "v2-parked-shelf":
      return (
        previous.type === item.type &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
  }
}

/** Fork: a crew row's status slot shows its coordinator's label, as on web and desktop. */
export function resolveThreadListV2CrewStatusLabel(
  thread: EnvironmentThreadShell,
  options: { readonly status: ThreadListV2Status; readonly woke: boolean },
): string | null {
  return resolveCrewStatusLabel({
    crew: true,
    statusLabel: thread.statusLabel,
    status: options.status,
    isWoke: options.woke,
  });
}

function resolveThreadListV2ItemTimeLabel(
  item: ThreadListV2Item,
  showSnoozeWakeLabel: boolean,
  resolve: MessageResolver,
): string {
  const { thread, variant } = item;
  if (showSnoozeWakeLabel) return "";
  if (
    variant === "card" &&
    (resolveThreadListV2RowStatus(thread) !== "ready" ||
      item.wokeAt !== null ||
      threadHasUnseenCompletion(thread))
  )
    return "";
  return relativeTime(
    resolveThreadActivityTimestamp(thread) ?? thread.createdAt,
    undefined,
    resolve,
  );
}

export function buildThreadListV2ListItems(input: {
  readonly items: ReadonlyArray<ThreadListV2Item>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  /** Fork: the agent tiles, which lead the list. */
  readonly agents?: ReadonlyArray<ThreadListV2Agent>;
  /** Fork: the Workers section, which holds the rest of the list; none while searching. */
  readonly workers?: { readonly count: number; readonly expanded: boolean };
  readonly selectedThreadKey?: string | null;
  readonly workingCount?: number;
  readonly workingShelfExpanded?: boolean;
  readonly workingShelfHeaderIndex?: number | null;
  readonly scheduledCount?: number;
  readonly scheduledShelfExpanded?: boolean;
  readonly scheduledShelfHeaderIndex?: number | null;
  readonly parkedCount?: number;
  readonly parkedShelfExpanded?: boolean;
  readonly parkedShelfHeaderIndex?: number | null;
  readonly snoozeLabelNow?: string;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly moveTargets?: ReadonlyMap<string, ThreadListV2RowMoves>;
  readonly shelfPreferencesLoading?: boolean;
  readonly resolve?: MessageResolver;
}): ThreadListV2ListItem[] {
  const resolve = input.resolve ?? m;
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const threadItems = input.items.map((item): ThreadListV2ListItem => {
    const snoozeWakeLabelText =
      item.snoozed && item.thread.snoozedUntil != null && input.snoozeLabelNow !== undefined
        ? snoozeWakeLabel(item.thread.snoozedUntil, { now: input.snoozeLabelNow }, resolve)
        : undefined;
    // Put the clock on items so recycler equality limits ticks to rows displaying snooze preset times.
    const snoozePresetMinute =
      !item.snoozed &&
      input.snoozeLabelNow !== undefined &&
      (input.snoozeEnvironmentIds?.has(item.thread.environmentId) ?? true) &&
      canSnooze(item.thread, { now: input.snoozeLabelNow })
        ? input.snoozeLabelNow
        : undefined;
    const move =
      item.variant === "card"
        ? input.moveTargets?.get(`${item.thread.environmentId}:${item.thread.id}`)
        : undefined;
    return {
      type: "v2-thread",
      key: `v2-thread:${item.thread.environmentId}:${item.thread.id}`,
      item,
      snoozeWakeLabelText,
      timeLabel: resolveThreadListV2ItemTimeLabel(item, snoozeWakeLabelText !== undefined, resolve),
      snoozePresetMinute,
      showTrailingDivider: false,
      hasQueuedMessages:
        queuedThreadKeys?.has(`${item.thread.environmentId}:${item.thread.id}`) === true,
      moveUpTarget: move?.moveUpTarget ?? null,
      moveDownTarget: move?.moveDownTarget ?? null,
    };
  });
  const pendingItems = input.pendingTasks.map((pendingTask, index): ThreadListV2ListItem => ({
    type: "v2-pending",
    key: `v2-${pendingTask.key}`,
    pendingTask,
    showPendingDivider: index === 0,
    showTrailingDivider: false,
  }));
  const workingCount = input.workingCount ?? 0;
  const workingShelfHeaderIndex = input.workingShelfHeaderIndex ?? null;
  const scheduledCount = input.scheduledCount ?? 0;
  const scheduledShelfHeaderIndex = input.scheduledShelfHeaderIndex ?? null;
  const parkedCount = input.parkedCount ?? 0;
  const parkedShelfHeaderIndex = input.parkedShelfHeaderIndex ?? null;
  const scheduledEnd = parkedShelfHeaderIndex ?? threadItems.length;
  const workingEnd = scheduledShelfHeaderIndex ?? scheduledEnd;
  const activeEnd = workingShelfHeaderIndex ?? workingEnd;
  const result: ThreadListV2ListItem[] = [...pendingItems, ...threadItems.slice(0, activeEnd)];
  const shelfDisabled = input.shelfPreferencesLoading === true;
  if (workingShelfHeaderIndex !== null && workingCount > 0) {
    result.push({
      type: "v2-working-shelf",
      key: "v2-working-shelf",
      count: workingCount,
      expanded: input.workingShelfExpanded === true,
      disabled: shelfDisabled,
    });
    result.push(...threadItems.slice(workingShelfHeaderIndex, workingEnd));
  }
  if (scheduledShelfHeaderIndex !== null && scheduledCount > 0) {
    result.push({
      type: "v2-scheduled-shelf",
      key: "v2-scheduled-shelf",
      count: scheduledCount,
      expanded: input.scheduledShelfExpanded === true,
      disabled: shelfDisabled,
    });
    result.push(...threadItems.slice(scheduledShelfHeaderIndex, scheduledEnd));
  }
  if (parkedShelfHeaderIndex !== null && parkedCount > 0) {
    result.push({
      type: "v2-parked-shelf",
      key: "v2-parked-shelf",
      count: parkedCount,
      expanded: input.parkedShelfExpanded === true,
      disabled: shelfDisabled,
    });
    result.push(...threadItems.slice(parkedShelfHeaderIndex));
  }
  // Fork: the agent tiles lead, then the Workers section holds the list as upstream lays it out.
  // Closed, it still lists the open thread, as the shelves do.
  const workersCount = (input.workers?.count ?? 0) + input.pendingTasks.length;
  const workerItems =
    input.workers === undefined || input.workers.expanded
      ? result
      : result.filter(
          (entry) =>
            entry.type === "v2-thread" &&
            `${entry.item.thread.environmentId}:${entry.item.thread.id}` ===
              input.selectedThreadKey,
        );
  const sections: ThreadListV2ListItem[] = [
    ...(input.agents?.length
      ? [
          {
            type: "v2-agent-tiles" as const,
            key: "v2-agent-tiles" as const,
            agents: input.agents,
          },
        ]
      : []),
    ...(input.workers !== undefined && workersCount > 0
      ? [
          {
            type: "v2-workers-shelf" as const,
            key: "v2-workers-shelf" as const,
            count: workersCount,
            expanded: input.workers.expanded,
            disabled: shelfDisabled,
          },
        ]
      : []),
    ...workerItems,
  ];
  return sections.map((entry, index) => {
    if (entry.type !== "v2-thread" && entry.type !== "v2-pending") return entry;
    const next = sections[index + 1];
    const showTrailingDivider =
      next?.type === "v2-thread" || (next?.type === "v2-pending" && !next.showPendingDivider);
    return showTrailingDivider === entry.showTrailingDivider
      ? entry
      : { ...entry, showTrailingDivider };
  });
}

export function buildThreadListV2Items(input: {
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly searchQuery: string;
  readonly matchedThreadKeys?: ReadonlySet<string>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly now: string;
  readonly workingShelfEnabled?: boolean;
  readonly workingShelfExpanded?: boolean;
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
  readonly inboxReturnAt?: (thread: EnvironmentThreadShell) => number | undefined;
  readonly scheduledShelfExpanded?: boolean;
  readonly parkedShelfExpanded?: boolean;
  readonly selectedThreadKey?: string | null;
  /** Fork: the agent tiles, which the layout leaves out. */
  readonly agents?: ReadonlySet<EnvironmentThreadShell>;
  /**
   * Fork: the Workers page orders by what each thread is doing (`resolveThreadListV2WorkerRank`)
   * instead of a Working shelf; within a rank the list keeps its own order. Scheduled and Parked
   * stay last.
   */
  readonly ranked?: boolean;
  /**
   * Fork: the only threads to place, keyed `environmentId:threadId`. The rest still decide who
   * is crew, so a coordinator's workers keep their labels when listed without it.
   */
  readonly scopeThreadKeys?: ReadonlySet<string>;
}): ThreadListV2Layout {
  const now = input.now;
  const pending =
    input.pendingOrder == null
      ? null
      : reconcilePendingThreadOrder(
          input.pendingOrder,
          getThreadListV2OrderedSection({
            ...input,
            section: input.pendingOrder.section,
            pendingOrder: null,
          }),
        );
  const query = foldSearchQuery(input.searchQuery);
  const nowMs = Date.parse(now);
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;

  const workingShelfEnabled = input.workingShelfEnabled === true;
  const pinned: EnvironmentThreadShell[] = [];
  const active: EnvironmentThreadShell[] = [];
  const working: EnvironmentThreadShell[] = [];
  const scheduled: EnvironmentThreadShell[] = [];
  const parked: EnvironmentThreadShell[] = [];
  let nextSnoozeWakeAt: string | null = null;
  const listedThreads = input.threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      isListedThreadLineage(thread.lineage) &&
      (input.environmentId === null || thread.environmentId === input.environmentId) &&
      (projectKeys === null || projectKeys.has(`${thread.environmentId}:${thread.projectId}`)),
  );
  // The same matches as the command palette, typo fallback included. Only
  // listed threads are ranked: a hidden exact match must not turn typos off.
  const rankedMatches =
    query.length > 0
      ? rankSearchItems(listedThreads, (thread, options) =>
          scoreThreadSearch(query, threadSearchSubject(thread, null), nowMs, {
            ...options,
            picks: false,
          }),
        ).map(({ item }) => item)
      : null;
  const matchingThreads = rankedMatches === null ? null : new Set(rankedMatches);
  const crew = resolveAppCoordinatorGroup(listedThreads).crew;
  // Threads listed only because their messages match; only their rows show
  // the message and open at it.
  const contentOnlyThreadKeys = new Set<string>();
  for (const thread of listedThreads) {
    if (matchingThreads !== null && !matchingThreads.has(thread)) {
      const key = threadSearchMatchKey({
        environmentId: thread.environmentId,
        threadId: thread.id,
      });
      if (input.matchedThreadKeys?.has(key) !== true) continue;
      contentOnlyThreadKeys.add(key);
    }
    if (input.agents?.has(thread) === true) continue;
    if (
      input.scopeThreadKeys !== undefined &&
      !input.scopeThreadKeys.has(`${thread.environmentId}:${thread.id}`)
    ) {
      continue;
    }
    const supportsSnooze = input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true;
    if (supportsSnooze && effectiveSnoozed(thread, { now })) {
      if (isIndefiniteSnooze(thread.snoozedUntil)) {
        parked.push(thread);
        continue;
      }
      scheduled.push(thread);
      if (
        thread.snoozedUntil != null &&
        (nextSnoozeWakeAt === null ||
          parseTimestampMs(thread.snoozedUntil) < parseTimestampMs(nextSnoozeWakeAt))
      ) {
        nextSnoozeWakeAt = thread.snoozedUntil;
      }
      continue;
    }
    if (thread.pinnedAt != null) {
      pinned.push(thread);
    } else if (workingShelfEnabled && (input.isWorking ?? isThreadWorking)(thread)) {
      working.push(thread);
    } else {
      active.push(thread);
    }
  }

  if (rankedMatches !== null) {
    // Searching lists every match by rank across shelves, as the palette and
    // the web sidebar do, then threads listed for their messages in the
    // server's order. Each row keeps its shelf's look.
    const snoozedThreads = new Set([...scheduled, ...parked]);
    const pinnedThreads = new Set(pinned);
    const threadByKey = new Map(
      listedThreads.map((thread) => [
        threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
        thread,
      ]),
    );
    const contentOnly = [...(input.matchedThreadKeys ?? [])].flatMap((key) => {
      const thread = contentOnlyThreadKeys.has(key) ? threadByKey.get(key) : undefined;
      return thread ? [thread] : [];
    });
    const results = [...rankedMatches, ...contentOnly];
    return {
      items: results.map((thread, index) => ({
        thread,
        variant: snoozedThreads.has(thread) ? "slim" : "card",
        snoozed: snoozedThreads.has(thread),
        pinned: pinnedThreads.has(thread),
        wokeAt: snoozedThreads.has(thread) ? null : resolveThreadListV2WokeAt(thread, { now }),
        isLast: index === results.length - 1,
        ...(crew.has(thread) ? { crew: true } : {}),
      })),
      listedCount: results.length,
      workingCount: 0,
      workingShelfHeaderIndex: null,
      scheduledCount: 0,
      scheduledShelfHeaderIndex: null,
      parkedCount: 0,
      parkedShelfHeaderIndex: null,
      nextSnoozeWakeAt,
      contentOnlyThreadKeys,
    };
  }

  const orderedActive = workingShelfEnabled
    ? sortInboxThreadsByReturn(active, input.inboxReturnAt)
    : applyPendingThreadOrder(sortThreadsForListV2(active), "active", pending);
  const orderedWorking = sortWorkingThreadsBySend(working);
  const orderedScheduled = [...scheduled].sort(
    (left, right) =>
      parseTimestampMs(left.snoozedUntil ?? "") - parseTimestampMs(right.snoozedUntil ?? ""),
  );
  // Parked threads share one wake marker, so the latest parked comes first.
  const orderedParked = [...parked].sort(
    (left, right) =>
      parseTimestampMs(right.snoozedAt ?? "") - parseTimestampMs(left.snoozedAt ?? ""),
  );
  const selectedThreadKey = input.selectedThreadKey ?? null;
  const visibleWorking =
    input.workingShelfExpanded === true
      ? orderedWorking
      : orderedWorking.filter(
          (thread) => `${thread.environmentId}:${thread.id}` === selectedThreadKey,
        );
  const shelfRows = (ordered: EnvironmentThreadShell[], expanded: boolean | undefined) =>
    expanded === true
      ? ordered
      : ordered.filter((thread) => `${thread.environmentId}:${thread.id}` === selectedThreadKey);

  const items: ThreadListV2Item[] = [];
  const orderedPinned = applyPendingThreadOrder(
    sortPinnedThreadsByOrderKey(pinned),
    "pinned",
    pending,
  );
  const unshelved = [...orderedPinned, ...orderedActive];
  const rankOf = (thread: EnvironmentThreadShell) =>
    resolveThreadListV2WorkerRank(thread, { now, crew: crew.has(thread) });
  for (const thread of input.ranked
    ? unshelved
        .map((thread, index) => ({ thread, index, rank: rankOf(thread) }))
        .sort((left, right) => left.rank - right.rank || left.index - right.index)
        .map((entry) => entry.thread)
    : unshelved) {
    items.push({
      thread,
      variant: "card",
      snoozed: false,
      pinned: thread.pinnedAt != null,
      wokeAt: resolveThreadListV2WokeAt(thread, { now }),
      isLast: false,
    });
  }
  const workingShelfHeaderIndex = orderedWorking.length > 0 ? items.length : null;
  for (const thread of visibleWorking) {
    items.push({
      thread,
      variant: "card",
      snoozed: false,
      pinned: false,
      wokeAt: resolveThreadListV2WokeAt(thread, { now }),
      isLast: false,
    });
  }
  const pushSnoozedRows = (rows: EnvironmentThreadShell[]) => {
    for (const thread of rows) {
      items.push({
        thread,
        variant: "slim",
        snoozed: true,
        pinned: false,
        wokeAt: null,
        isLast: false,
      });
    }
  };
  const scheduledShelfHeaderIndex = orderedScheduled.length > 0 ? items.length : null;
  pushSnoozedRows(shelfRows(orderedScheduled, input.scheduledShelfExpanded));
  const parkedShelfHeaderIndex = orderedParked.length > 0 ? items.length : null;
  pushSnoozedRows(shelfRows(orderedParked, input.parkedShelfExpanded));
  const last = items.at(-1);
  if (last) {
    items[items.length - 1] = { ...last, isLast: true };
  }
  const crewItems =
    crew.size === 0
      ? items
      : items.map((item) => (crew.has(item.thread) ? { ...item, crew: true } : item));
  return {
    items: crewItems,
    listedCount: pinned.length + active.length + working.length + scheduled.length + parked.length,
    workingCount: orderedWorking.length,
    workingShelfHeaderIndex,
    scheduledCount: orderedScheduled.length,
    scheduledShelfHeaderIndex,
    parkedCount: orderedParked.length,
    parkedShelfHeaderIndex,
    nextSnoozeWakeAt,
    contentOnlyThreadKeys,
  };
}

/**
 * Fork: the agents among `threads`, in pin order: the listed pinned threads that are not crew,
 * snoozed or not. The home's tiles and a thread's agent tabs both show these.
 */
export function resolveThreadListV2AgentThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): EnvironmentThreadShell[] {
  const listed = threads.filter(
    (thread) => thread.archivedAt === null && isListedThreadLineage(thread.lineage),
  );
  const crew = resolveAppCoordinatorGroup(listed).crew;
  return sortPinnedThreadsByOrderKey(
    listed.filter((thread) => thread.pinnedAt != null && !crew.has(thread)),
  );
}

const FOR_YOU_STATUSES: ReadonlySet<ThreadListV2Status> = new Set([
  "approval",
  "input",
  "request",
  "failed",
  "limited",
]);

/**
 * Fork: the box a thread gets on a world home, or null for one that has finished and carries no
 * label. It follows the thread's card, so the home and the Workers list never disagree: whatever
 * the card would say (its own status first, then the coordinator's label) decides the box.
 */
export function resolveThreadListV2CrewState(
  thread: EnvironmentThreadShell,
  options: { readonly now: string; readonly crew: boolean },
): ThreadListV2CrewState | null {
  const status = resolveThreadListV2RowStatus(thread);
  if (FOR_YOU_STATUSES.has(status)) return "forYou";
  const woke = status === "ready" && resolveThreadListV2WokeAt(thread, options) !== null;
  if (woke) return "forYou";
  // Only a worker's card carries its coordinator's label.
  const label = options.crew ? resolveThreadListV2CrewStatusLabel(thread, { status, woke }) : null;
  if (label === CREW_LABEL_WAITING_FOR_USER || label === CREW_LABEL_FAILED) return "forYou";
  if (label === CREW_LABEL_TESTING) return "working";
  if (label !== null) return "waiting";
  if (status === "waiting") return "waiting";
  // A live run, or one the phone is still reaching: the worker is at it either way.
  return status === "ready" ? null : "working";
}

/**
 * Fork: where a thread sits on the ranked Workers page: working first, then holding something for
 * the captain, then queued by its coordinator, then the rest. It reads the same box the world home
 * and the workers mini-map draw, so the list's top always matches the blue dots.
 */
export function resolveThreadListV2WorkerRank(
  thread: EnvironmentThreadShell,
  options: { readonly now: string; readonly crew: boolean },
): 0 | 1 | 2 | 3 {
  const state = resolveThreadListV2CrewState(thread, options);
  if (state === "working") return 0;
  if (state === "forYou") return 1;
  return state === "waiting" && options.crew && thread.statusLabel === CREW_LABEL_QUEUED ? 2 : 3;
}

const CREW_STATE_ORDER: Readonly<Record<ThreadListV2CrewState, number>> = {
  working: 0,
  forYou: 1,
  waiting: 2,
};

/** Fork: a coordinator's workers and their boxes, or null for a thread that is no coordinator. */
export function resolveThreadListV2CoordinatorCrew(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly now: string;
}): {
  readonly members: ReadonlyArray<EnvironmentThreadShell>;
  /** Working first, then for the captain, then waiting: the mini-map's order. */
  readonly states: ReadonlyArray<ThreadListV2CrewState>;
} | null {
  const listed = input.threads.filter(
    (thread) => thread.archivedAt === null && isListedThreadLineage(thread.lineage),
  );
  const coordinator = listed.find(
    (thread) => thread.environmentId === input.environmentId && thread.id === input.threadId,
  );
  if (coordinator === undefined) return null;
  const group = resolveAppCoordinatorGroup(listed);
  if (!group.coordinators.has(coordinator)) return null;
  const members =
    resolveThreadListV2AgentCrews(listed, [coordinator], group.crew).get(coordinator) ?? [];
  const states = members
    .flatMap((member) => {
      const state = resolveThreadListV2CrewState(member, { now: input.now, crew: true });
      return state === null ? [] : [state];
    })
    .sort((left, right) => CREW_STATE_ORDER[left] - CREW_STATE_ORDER[right]);
  return { members, states };
}

/**
 * Fork: each agent's workers among `listed`, in the order the agent started them. A worker of a
 * worker (a secondmate's crew) sits with the agent at the top of its chain.
 */
function resolveThreadListV2AgentCrews(
  listed: ReadonlyArray<EnvironmentThreadShell>,
  agents: ReadonlyArray<EnvironmentThreadShell>,
  crew: ReadonlySet<EnvironmentThreadShell>,
): ReadonlyMap<EnvironmentThreadShell, EnvironmentThreadShell[]> {
  const crews = new Map<EnvironmentThreadShell, EnvironmentThreadShell[]>(
    agents.map((agent) => [agent, []]),
  );
  if (crew.size === 0) return crews;
  const byKey = new Map(listed.map((thread) => [`${thread.environmentId}:${thread.id}`, thread]));
  for (const member of crew) {
    let top: EnvironmentThreadShell | undefined = member;
    // A chain can only be as long as the list, which also ends a loop of threads naming each other.
    for (let step = 0; step < listed.length && top !== undefined && crew.has(top); step += 1) {
      const coordinatorId = crewCoordinatorOf(top);
      top = coordinatorId === null ? undefined : byKey.get(`${top.environmentId}:${coordinatorId}`);
    }
    if (top !== undefined) crews.get(top)?.push(member);
  }
  for (const members of crews.values()) {
    members.sort(
      (left, right) =>
        parseTimestampMs(left.createdAt) - parseTimestampMs(right.createdAt) ||
        left.id.localeCompare(right.id),
    );
  }
  return crews;
}

/**
 * Fork: the agents the home shows as tiles or as a world: the agents in scope, each with its
 * workers' boxes. A search lists every match flat, so it shows none.
 */
export function resolveThreadListV2Agents(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly searchQuery: string;
  readonly now: string;
}): ThreadListV2Agent[] {
  if (foldSearchQuery(input.searchQuery).length > 0) return [];
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const scoped = input.threads.filter(
    (thread) =>
      (input.environmentId === null || thread.environmentId === input.environmentId) &&
      (projectKeys === null || projectKeys.has(`${thread.environmentId}:${thread.projectId}`)),
  );
  const agents = resolveThreadListV2AgentThreads(scoped);
  const listed = scoped.filter(
    (thread) => thread.archivedAt === null && isListedThreadLineage(thread.lineage),
  );
  const group = resolveAppCoordinatorGroup(listed);
  const crews = resolveThreadListV2AgentCrews(listed, agents, group.crew);
  return agents.map((thread) => ({
    thread,
    variant: "card",
    snoozed: false,
    pinned: true,
    wokeAt: resolveThreadListV2WokeAt(thread, { now: input.now }),
    isLast: false,
    coordinator: group.coordinators.has(thread),
    state: resolveThreadListV2CrewState(thread, { now: input.now, crew: false }),
    crewStates: (crews.get(thread) ?? []).flatMap((member) => {
      const state = resolveThreadListV2CrewState(member, { now: input.now, crew: true });
      return state === null ? [] : [state];
    }),
  }));
}
