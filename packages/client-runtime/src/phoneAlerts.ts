import type { ThreadId } from "@t3tools/contracts";

/**
 * Fork: a thread's "Alert my phone" switch. Pinned agents offer it; a marked thread keeps it, so
 * it can be turned off once the thread is unpinned, since the server alerts for it pinned or not.
 * Null hides the switch, as it does until the thread's environment settings load.
 */
export function threadPhoneAlertsSwitch(input: {
  readonly pinnedAgent: boolean;
  readonly threadId: ThreadId;
  readonly markedThreadIds: ReadonlyArray<ThreadId> | undefined;
}): boolean | null {
  if (input.markedThreadIds === undefined) return null;
  const on = input.markedThreadIds.includes(input.threadId);
  return on || input.pinnedAgent ? on : null;
}
