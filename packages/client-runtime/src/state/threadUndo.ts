import { effectiveSnoozed, type ThreadSnoozeShell } from "./threadSettled.ts";

// Shared across hook instances so sidebar, header and menu actions invalidate each other.
const currentActions = new Map<string, symbol>();
const listeners = new Set<() => void>();
let actionSequence = 0;

/** Monotonic token captured when an undoable action starts so slower batches cannot replace newer notices. */
export function nextSequence(): number {
  actionSequence += 1;
  return actionSequence;
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify() {
  for (const listener of listeners) listener();
}

export function begin(kind: string, threadKey: string) {
  const key = JSON.stringify([kind, threadKey]);
  const token = Symbol();
  currentActions.set(key, token);
  notify();
  const isCurrent = () => currentActions.get(key) === token;
  return {
    isCurrent,
    finish: () => {
      if (isCurrent()) {
        currentActions.delete(key);
        notify();
      }
    },
  };
}

export function invalidate(kind: string, threadKey: string) {
  currentActions.delete(JSON.stringify([kind, threadKey]));
  notify();
}

export type ThreadUndoStep =
  | { readonly action: "unsnooze" }
  /** `orderKey: null` restores a pin saved without a manual order; omitted pins at the top. */
  | { readonly action: "pin"; readonly orderKey?: string | null }
  | { readonly action: "snooze"; readonly snoozedUntil: string };

export type ThreadUndoPlan = readonly [ThreadUndoStep, ...ThreadUndoStep[]];

export type ThreadUndoSource = {
  readonly pinOrderKey?: string | null;
} & Partial<ThreadSnoozeShell>;

export function planThreadUndo(
  action: "snooze" | "unpin",
  thread?: ThreadUndoSource | null,
  options?: { readonly now?: string },
): ThreadUndoPlan {
  // oxlint-disable-next-line effecttsgo/global-date -- synchronous planner; callers can inject `now` and the wall clock is only the default
  const now = options?.now ?? new Date().toISOString();
  const snoozedUntil =
    thread?.snoozedUntil != null &&
    effectiveSnoozed(
      {
        ...thread,
        hasPendingApprovals: thread.hasPendingApprovals ?? false,
        hasPendingUserInput: thread.hasPendingUserInput ?? false,
      },
      { now },
    )
      ? thread.snoozedUntil
      : null;
  if (action === "snooze") {
    if (snoozedUntil != null) {
      return [{ action: "snooze", snoozedUntil }];
    }
    return [{ action: "unsnooze" }];
  }
  const pin: ThreadUndoStep = {
    action: "pin",
    ...(thread != null ? { orderKey: thread.pinOrderKey ?? null } : {}),
  };
  // Pinning clears snooze on the server; restore it after restoring pin placement.
  const snooze = snoozedUntil != null ? [{ action: "snooze" as const, snoozedUntil }] : [];
  return [pin, ...snooze];
}

/** True when a snooze restore failed because its prior wake time already elapsed. */
export function isExpiredSnoozeRestoreFailure(error: unknown, snoozedUntil: string): boolean {
  // oxlint-disable-next-line effecttsgo/global-date -- synchronous predicate comparing a wake time with the wall clock
  if (Date.parse(snoozedUntil) <= Date.now()) return true;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "cause" in error
        ? String((error as { readonly cause?: unknown }).cause)
        : String(error);
  return /is not in the future/i.test(message);
}

export async function executeThreadUndo<Result>(
  plan: ThreadUndoPlan,
  execute: (step: ThreadUndoStep) => Promise<Result>,
  succeeded: (result: Result) => boolean,
): Promise<Result> {
  let result = await execute(plan[0]);
  for (const step of plan.slice(1)) {
    if (!succeeded(result)) return result;
    // A snooze can expire before Undo runs, and the server rejects an expired restore.
    // oxlint-disable-next-line effecttsgo/global-date
    if (step.action === "snooze" && Date.parse(step.snoozedUntil) <= Date.now()) continue;
    result = await execute(step);
  }
  return result;
}
