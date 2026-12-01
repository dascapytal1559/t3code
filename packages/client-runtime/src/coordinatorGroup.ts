import type { ThreadId } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import type { EnvironmentThreadShell } from "./state/models.ts";

/**
 * Fork: the coordinator a thread names, if any. A coordinator is an unarchived thread pinned as
 * its project's coordinator or named by some thread; its crew are the other unarchived threads
 * naming it. Web, desktop and the phone list both above Pinned and keep them out of Working.
 */
export type CoordinatorOf<T> = (thread: T) => ThreadId | null;

type GroupThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "archivedAt" | "coordinator"
>;

export interface CoordinatorGroup<T> {
  readonly coordinators: ReadonlySet<T>;
  readonly crew: ReadonlySet<T>;
}

const NO_GROUP: CoordinatorGroup<never> = { coordinators: new Set(), crew: new Set() };

const threadKey = (thread: Pick<GroupThread, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;

export function resolveCoordinatorGroup<T extends GroupThread>(
  threads: readonly T[],
  coordinatorOf: CoordinatorOf<T>,
): CoordinatorGroup<T> {
  const byKey = new Map(threads.map((thread) => [threadKey(thread), thread] as const));
  const coordinators = new Set<T>();
  const crew = new Set<T>();
  for (const thread of threads) {
    if (thread.coordinator === true && thread.archivedAt === null) coordinators.add(thread);
    const coordinatorId = coordinatorOf(thread);
    if (coordinatorId === null) continue;
    const coordinator = byKey.get(`${thread.environmentId}:${coordinatorId}`);
    if (coordinator === undefined || coordinator.archivedAt !== null) continue;
    coordinators.add(coordinator);
    if (thread !== coordinator && thread.archivedAt === null) crew.add(thread);
  }
  if (coordinators.size === 0) return NO_GROUP;
  // A coordinator that is itself crew, such as a FirstMate secondmate, stays with its crewmates.
  for (const member of crew) coordinators.delete(member);
  return { coordinators, crew };
}

/**
 * Where a thread a list would otherwise put in `section` goes instead, if anywhere. It runs
 * before the Working split, so neither ever reaches Working. Snoozing or settling is the way out
 * of the group; pinning changes nothing because the group already sits above Pinned.
 */
export function coordinatorGroupSlot<T>(
  group: CoordinatorGroup<T>,
  thread: T,
  section: string,
): "coordinator" | "crew" | null {
  if (section === "snoozed" || section === "settled") return null;
  if (group.coordinators.has(thread)) return "coordinator";
  return group.crew.has(thread) ? "crew" : null;
}

type CrewThread = GroupThread & Pick<EnvironmentThreadShell, "crewOf">;

/** The coordinator a thread was launched as crew of. */
export const crewCoordinatorOf: CoordinatorOf<CrewThread> = (thread) => thread.crewOf ?? null;

/** The coordinator group the apps show and open. */
export function resolveAppCoordinatorGroup<T extends CrewThread>(
  threads: readonly T[],
): CoordinatorGroup<T> {
  return resolveCoordinatorGroup(threads, crewCoordinatorOf);
}

/** Whether a thread is crew, judged from it and the coordinator it names, as the sidebar does. */
export function isCrewOf<T extends CrewThread>(thread: T, coordinator: T | null): boolean {
  return coordinator !== null && resolveAppCoordinatorGroup([thread, coordinator]).crew.has(thread);
}

const newestFirst = (
  left: Pick<EnvironmentThreadShell, "createdAt">,
  right: Pick<EnvironmentThreadShell, "createdAt">,
) => right.createdAt.localeCompare(left.createdAt);

/**
 * The group as a tree one level deep: each coordinator, newest first, with its crew, newest
 * first. A secondmate's own workers hang beside it under the coordinator it works for, as the
 * desktop sidebar lists every crewmate in one tree.
 */
export function crewTree<T extends CrewThread & Pick<EnvironmentThreadShell, "createdAt">>(
  group: CoordinatorGroup<T>,
): ReadonlyArray<{ readonly coordinator: T; readonly crew: ReadonlyArray<T> }> {
  const crewByKey = new Map([...group.crew].map((thread) => [threadKey(thread), thread] as const));
  const coordinatorByKey = new Map(
    [...group.coordinators].map((thread) => [threadKey(thread), thread] as const),
  );
  const crewByCoordinator = new Map<T, T[]>(
    [...group.coordinators].map((coordinator) => [coordinator, []] as const),
  );
  for (const member of group.crew) {
    const seen = new Set<T>();
    let current: T | undefined = member;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const parentKey =
        current.crewOf === undefined ? null : `${current.environmentId}:${current.crewOf}`;
      if (parentKey === null) break;
      const coordinator = coordinatorByKey.get(parentKey);
      if (coordinator !== undefined) {
        crewByCoordinator.get(coordinator)?.push(member);
        break;
      }
      current = crewByKey.get(parentKey);
    }
  }
  return [...group.coordinators].sort(newestFirst).map((coordinator) => ({
    coordinator,
    crew: [...(crewByCoordinator.get(coordinator) ?? [])].sort(newestFirst),
  }));
}

/** The label FirstMate puts on a crewmate that is waiting for the user. */
export const CREW_LABEL_WAITING_FOR_USER = "Waiting for captain";
/** The label FirstMate puts on a crewmate in a validation run. */
const CREW_LABEL_TESTING = "Testing";
/** The label FirstMate puts on a crewmate whose run broke; it reads red like T3's own Failed. */
export const CREW_LABEL_FAILED = "Failed";

// Labels that name whose move it is but not when it ends. A dated or scheduled label
// ("Waiting · 2 Dec", "Snoozed", "☾︎ Scheduled") already says when, so it gets no timer.
const ELAPSED_CREW_LABELS: ReadonlySet<string> = new Set([
  CREW_LABEL_WAITING_FOR_USER,
  CREW_LABEL_TESTING,
  CREW_LABEL_FAILED,
  "Waiting",
  "Queued",
]);

/** Whether a crew card shows how long its label has stood, counted from `statusLabelSince`. */
export function crewStatusLabelShowsElapsed(label: string): boolean {
  return ELAPSED_CREW_LABELS.has(label);
}

/**
 * How long a crew label has stood, in one compact unit ("45s", "12m", "4h", "2d"): a label can
 * stand for days, and "48h 0m" would crowd the card's title.
 */
export function formatCrewLabelElapsed(elapsedMs: number, resolve: MFunctionType = mFallback) {
  const seconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  if (seconds < 60) return resolve(msg("{count}s", { count: seconds }));
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return resolve(msg("{count}m", { count: minutes }));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return resolve(msg("{count}h", { count: hours }));
  return resolve(msg("{count}d", { count: Math.floor(hours / 24) }));
}

const CALM_STATUSES: ReadonlySet<string> = new Set(["working", "waiting", "ready"]);

/**
 * The label a crew card shows in its status slot. It stands in for a calm status or the age only:
 * a label is a coordinator's note and can lag, so a thread that needs the user still says so.
 */
export function resolveCrewStatusLabel(input: {
  readonly crew: boolean;
  readonly statusLabel: string | undefined;
  readonly status: string;
  readonly isWoke: boolean;
}): string | null {
  if (!input.crew || input.statusLabel === undefined || input.isWoke) return null;
  return CALM_STATUSES.has(input.status) ? input.statusLabel : null;
}

/**
 * Whether a coordinator card's status slot shows how long ago it started, which says when it is
 * due for a fresh session. Busy and needs-the-user statuses keep the slot, as on crew cards.
 */
export function showsCoordinatorAge(input: {
  readonly coordinator: boolean;
  readonly status: string;
  readonly isWoke: boolean;
}): boolean {
  return input.coordinator && input.status === "ready" && !input.isWoke;
}

/**
 * The coordinator a fresh page load opens instead of a new draft, whatever its run status: a
 * restart ends every run, so a coordinator kept open all day is rarely live at launch.
 * Several coordinators open the most recently updated.
 */
export function resolveLaunchCoordinator<T extends Pick<EnvironmentThreadShell, "updatedAt">>(
  group: CoordinatorGroup<T>,
): T | null {
  let launch: T | null = null;
  for (const coordinator of group.coordinators) {
    if (launch === null || coordinator.updatedAt > launch.updatedAt) launch = coordinator;
  }
  return launch;
}
