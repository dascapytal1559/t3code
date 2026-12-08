import { useAtomValue } from "@effect/atom-react";
import { threadPhoneAlertsSwitch } from "@t3tools/client-runtime/phone-alerts";
import { AuthSettingsWriteScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";

import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { phonePushThroughEnvironments } from "../agent-awareness/environmentPushRegistration";

export interface PhoneAlertToggle {
  readonly on: boolean;
  readonly toggle: () => void;
}

/**
 * Fork: "Alert my phone" on a thread. A marked thread pushes each reply to the phone; the mark lives
 * in that environment's server settings, so every client shows the same switch. Pinned agents
 * offer it, and a marked thread keeps it so it can be turned off (`threadPhoneAlertsSwitch`).
 */
export function usePhoneAlertToggle(): (thread: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly pinnedAgent: boolean;
}) => PhoneAlertToggle | null {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const setThreadAlert = useAtomCommand(serverEnvironment.setPhoneThreadAlert, {
    label: "phone alerts thread toggle",
    reportFailure: true,
  });
  return (thread) => {
    if (!phonePushThroughEnvironments()) return null;
    if (!readEnvironmentScope(thread.environmentId, AuthSettingsWriteScope)) return null;
    const on = threadPhoneAlertsSwitch({
      pinnedAgent: thread.pinnedAgent,
      threadId: thread.threadId,
      markedThreadIds: configs.get(thread.environmentId)?.settings.phoneAlertThreadIds,
    });
    if (on === null) return null;
    return {
      on,
      toggle: () =>
        void setThreadAlert({
          environmentId: thread.environmentId,
          input: { threadId: thread.threadId, on: !on },
        }),
    };
  };
}
