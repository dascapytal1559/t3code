import { useAtomValue } from "@effect/atom-react";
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
 * Fork: "Alert my phone" on a pinned agent. A marked thread pushes each reply to the phone; the
 * mark lives in that environment's server settings, so every client shows the same switch.
 */
export function usePhoneAlertToggle(): (agent: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) => PhoneAlertToggle | null {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "phone alerts thread toggle",
    reportFailure: true,
  });
  return (agent) => {
    if (!phonePushThroughEnvironments()) return null;
    const marked = configs.get(agent.environmentId)?.settings.phoneAlertThreadIds;
    if (marked === undefined) return null;
    if (!readEnvironmentScope(agent.environmentId, AuthSettingsWriteScope)) return null;
    const on = marked.includes(agent.threadId);
    return {
      on,
      toggle: () =>
        void updateSettings({
          environmentId: agent.environmentId,
          input: {
            patch: {
              phoneAlertThreadIds: on
                ? marked.filter((threadId) => threadId !== agent.threadId)
                : [...marked, agent.threadId],
            },
          },
        }),
    };
  };
}
