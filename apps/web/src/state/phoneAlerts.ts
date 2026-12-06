import { isPinnedAgentThread, type ScopedThreadRef } from "@t3tools/contracts";

import { readEnvironment } from "./environments";
import { serverEnvironment } from "./server";
import { useAtomCommand } from "./use-atom-command";

/**
 * Fork: "Alert my phone" on a pinned agent thread. Null hides the menu item: the thread is not a
 * pinned agent, or its environment's settings have not loaded.
 */
export function readThreadPhoneAlerts(
  thread: Parameters<typeof isPinnedAgentThread>[0],
  threadRef: ScopedThreadRef,
): boolean | null {
  if (!isPinnedAgentThread(thread)) return null;
  return (
    readEnvironment(threadRef.environmentId)?.serverConfig?.settings.phoneAlertThreadIds.includes(
      threadRef.threadId,
    ) ?? null
  );
}

export function useSetThreadPhoneAlerts() {
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  return (threadRef: ScopedThreadRef, on: boolean) => {
    const others = (
      readEnvironment(threadRef.environmentId)?.serverConfig?.settings.phoneAlertThreadIds ?? []
    ).filter((id) => id !== threadRef.threadId);
    return updateSettings({
      environmentId: threadRef.environmentId,
      input: { patch: { phoneAlertThreadIds: on ? [...others, threadRef.threadId] : others } },
    });
  };
}
