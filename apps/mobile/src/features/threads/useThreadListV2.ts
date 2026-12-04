import type { EnvironmentId } from "@t3tools/contracts";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { useLocale, useMessages } from "gt-react-native";
import { useMemo, useSyncExternalStore } from "react";

import { scopedProjectKey } from "../../lib/scopedEntities";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  resolveThreadListV2Agents,
  resolveThreadListV2RowMoves,
  resolveThreadListV2SnoozePresetsByEnvironment,
  threadListInboxReturns,
  threadListV2LayoutTime,
  type ThreadListV2RowMoves,
} from "./threadListV2";

/**
 * Screens' select handlers read the content-only key set; a fresh one per list rebuild gave
 * every row a new handler whenever any thread shell changed. Keyed by a string, the set keeps
 * its identity until its keys change.
 */
function useKeySet(newlineSeparatedKeys: string): ReadonlySet<string> {
  return useMemo(
    () => new Set(newlineSeparatedKeys.length === 0 ? [] : newlineSeparatedKeys.split("\n")),
    [newlineSeparatedKeys],
  );
}

export function useThreadListV2SnoozePresets(
  settings: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
) {
  const resolve = useMessages();
  const locale = useLocale();
  const minute = threadListMinute(now);
  const presetsByEnvironment = useMemo(
    () => resolveThreadListV2SnoozePresetsByEnvironment(settings, minute, resolve, locale),
    [settings, minute, resolve, locale],
  );
  return { locale, presetsByEnvironment };
}

function threadListMinute(now: string) {
  return `${now.slice(0, 16)}:00.000Z`;
}

type LayoutInput = Parameters<typeof buildThreadListV2Items>[0];

/**
 * The React Compiler drops unread dependencies, so pass the expired-grace version through
 * this call to keep inbox updates tied to its subscription.
 */
function observeInbox(
  threads: Parameters<typeof threadListInboxReturns.observe>[0],
  _expiredGraceVersion: number,
) {
  return threadListInboxReturns.observe(threads);
}

/**
 * Shelf callbacks prevent compiler caching across the whole derivation, so each stage keeps
 * its own memo boundary to preserve the list's identity during unrelated navigation renders.
 */
export function useThreadListV2(input: {
  readonly threads: LayoutInput["threads"];
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: LayoutInput["projectRefs"];
  readonly searchQuery: string;
  /** Threads that match the search by content, keyed like `threadSearchMatchKey`. */
  readonly searchMatches: ReadonlyMap<string, unknown>;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly pinReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly activeReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly now: string;
  readonly pendingOrder: LayoutInput["pendingOrder"];
  readonly shelfPreferencesLoaded: boolean;
  readonly workingShelfEnabled: boolean;
  readonly workingShelfExpanded: boolean;
  readonly scheduledShelfExpanded: boolean;
  readonly parkedShelfExpanded: boolean;
  readonly selectedThreadKey: string | null;
  readonly workersExpanded: boolean;
  /**
   * Fork: without a home the list is the workers page, so it draws no tiles and no section, and
   * ranks its rows by what each is doing instead of shelving the working ones.
   */
  readonly noHome: boolean;
  /** Fork: the only threads to list, such as one coordinator's workers. */
  readonly scopeThreadKeys?: ReadonlySet<string>;
}) {
  // Rows hold resolved text, so two builds of an unchanged row compare equal; a language switch rebuilds them.
  const messages = useMessages();
  const { threads } = input;
  const ranked = input.noHome && foldSearchQuery(input.searchQuery).length === 0;
  const workingShelfEnabled = input.workingShelfEnabled && !input.noHome;
  const layoutTime = useMemo(
    () => threadListV2LayoutTime({ threads, now: input.now, searchQuery: input.searchQuery }),
    [threads, input.now, input.searchQuery],
  );
  // A thread can stop working when the threads change, or when its exit grace expires.
  const inboxVersion = useSyncExternalStore(
    threadListInboxReturns.subscribe,
    threadListInboxReturns.getSnapshot,
  );
  const inbox = useMemo(
    () => observeInbox(workingShelfEnabled ? threads : null, inboxVersion),
    [threads, workingShelfEnabled, inboxVersion],
  );
  const agents = useMemo(
    () =>
      resolveThreadListV2Agents({
        threads,
        environmentId: input.environmentId,
        projectRefs: input.projectRefs,
        searchQuery: input.searchQuery,
        now: layoutTime,
      }),
    [threads, input.environmentId, input.projectRefs, input.searchQuery, layoutTime],
  );
  const agentThreads = useMemo(() => new Set(agents.map((agent) => agent.thread)), [agents]);
  // Compute move targets per section; per-row planning is quadratic. A ranked list has no manual
  // order to move within.
  const moveTargets = useMemo(() => {
    if (ranked) return new Map<string, ThreadListV2RowMoves>();
    const sectionMoves = (section: "pinned" | "active") =>
      resolveThreadListV2RowMoves({
        threads,
        section,
        pendingOrder: input.pendingOrder,
        now: layoutTime,
        snoozeEnvironmentIds: input.snoozeEnvironmentIds,
        reorderableEnvironmentIds:
          section === "pinned" ? input.pinReorderEnvironmentIds : input.activeReorderEnvironmentIds,
        agents: agentThreads,
      });
    return new Map([
      ...sectionMoves("pinned"),
      ...(workingShelfEnabled ? [] : sectionMoves("active")),
    ]);
  }, [
    threads,
    input.pendingOrder,
    input.pinReorderEnvironmentIds,
    input.activeReorderEnvironmentIds,
    layoutTime,
    input.snoozeEnvironmentIds,
    workingShelfEnabled,
    agentThreads,
    ranked,
  ]);
  const layout = useMemo(
    () =>
      buildThreadListV2Items({
        pendingOrder: input.pendingOrder,
        threads: threads.filter((thread) => thread.archivedAt === null),
        environmentId: input.environmentId,
        projectRefs: input.projectRefs,
        searchQuery: input.searchQuery,
        matchedThreadKeys: new Set(input.searchMatches.keys()),
        snoozeEnvironmentIds: input.snoozeEnvironmentIds,
        now: layoutTime,
        workingShelfEnabled,
        workingShelfExpanded: input.workingShelfExpanded,
        inboxReturnAt: inbox.returnedAt,
        isWorking: inbox.isWorking,
        scheduledShelfExpanded: input.scheduledShelfExpanded,
        parkedShelfExpanded: input.parkedShelfExpanded,
        selectedThreadKey: input.selectedThreadKey,
        agents: agentThreads,
        ranked,
        scopeThreadKeys: input.scopeThreadKeys,
      }),
    [
      input.pendingOrder,
      threads,
      input.environmentId,
      input.projectRefs,
      input.searchQuery,
      input.searchMatches,
      input.snoozeEnvironmentIds,
      layoutTime,
      workingShelfEnabled,
      input.workingShelfExpanded,
      inbox.returnedAt,
      inbox.isWorking,
      input.scheduledShelfExpanded,
      input.parkedShelfExpanded,
      input.selectedThreadKey,
      agentThreads,
      ranked,
      input.scopeThreadKeys,
    ],
  );
  const contentOnlyThreadKeys = useKeySet([...layout.contentOnlyThreadKeys].sort().join("\n"));
  const pendingTasks = useMemo(() => {
    const scopedProjectKeys =
      input.projectRefs == null
        ? null
        : new Set(
            input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
          );
    const searchQuery = input.searchQuery.trim().toLocaleLowerCase();
    return input.pendingTasks.filter(
      (pendingTask) =>
        (input.environmentId === null || pendingTask.environmentId === input.environmentId) &&
        (scopedProjectKeys === null ||
          scopedProjectKeys.has(
            scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
          )) &&
        (searchQuery.length === 0 || pendingTask.title.toLocaleLowerCase().includes(searchQuery)),
    );
  }, [input.projectRefs, input.searchQuery, input.pendingTasks, input.environmentId]);
  const items = useMemo(
    () =>
      buildThreadListV2ListItems({
        items: layout.items,
        pendingTasks,
        agents: input.noHome ? [] : agents,
        workers:
          foldSearchQuery(input.searchQuery).length === 0 && !input.noHome
            ? { count: layout.listedCount, expanded: input.workersExpanded }
            : undefined,
        selectedThreadKey: input.selectedThreadKey,
        workingCount: layout.workingCount,
        workingShelfExpanded: input.workingShelfExpanded,
        workingShelfHeaderIndex: layout.workingShelfHeaderIndex,
        scheduledCount: layout.scheduledCount,
        scheduledShelfExpanded: input.scheduledShelfExpanded,
        scheduledShelfHeaderIndex: layout.scheduledShelfHeaderIndex,
        parkedCount: layout.parkedCount,
        parkedShelfExpanded: input.parkedShelfExpanded,
        parkedShelfHeaderIndex: layout.parkedShelfHeaderIndex,
        snoozeLabelNow: threadListMinute(input.now),
        snoozeEnvironmentIds: input.snoozeEnvironmentIds,
        queuedThreadKeys: input.queuedThreadKeys,
        moveTargets,
        shelfPreferencesLoading: !input.shelfPreferencesLoaded,
        resolve: messages,
      }),
    [
      layout,
      pendingTasks,
      input.workingShelfExpanded,
      input.scheduledShelfExpanded,
      input.parkedShelfExpanded,
      input.now,
      input.snoozeEnvironmentIds,
      input.queuedThreadKeys,
      moveTargets,
      input.shelfPreferencesLoaded,
      agents,
      input.searchQuery,
      input.workersExpanded,
      input.selectedThreadKey,
      input.noHome,
      messages,
    ],
  );
  return { layout, items, contentOnlyThreadKeys, ranked };
}
