import { threadPhoneAlertsSwitch } from "@t3tools/client-runtime/phone-alerts";
import { isPinnedAgentThread, type ScopedThreadRef } from "@t3tools/contracts";

import { readEnvironment } from "./environments";
import { serverEnvironment } from "./server";
import { useAtomCommand } from "./use-atom-command";

/** Fork: "Alert my phone" on a thread; null hides the menu item (see `threadPhoneAlertsSwitch`). */
export function readThreadPhoneAlerts(
  thread: Parameters<typeof isPinnedAgentThread>[0],
  threadRef: ScopedThreadRef,
): boolean | null {
  return threadPhoneAlertsSwitch({
    pinnedAgent: isPinnedAgentThread(thread),
    threadId: threadRef.threadId,
    markedThreadIds: readEnvironment(threadRef.environmentId)?.serverConfig?.settings
      .phoneAlertThreadIds,
  });
}

export function useSetThreadPhoneAlerts() {
  const setThreadAlert = useAtomCommand(serverEnvironment.setPhoneThreadAlert, {
    reportFailure: false,
  });
  return (threadRef: ScopedThreadRef, on: boolean) =>
    setThreadAlert({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, on },
    });
}
