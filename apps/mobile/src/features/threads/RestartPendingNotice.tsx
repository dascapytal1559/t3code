import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useRestartRequest } from "../../state/restart-request";
import { serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  messagesWaitingForRestart,
  queuedMessageDisplayText,
} from "./threadQueueControlPresentation";

const LISTED_MESSAGES = 3;
const NO_QUEUE_ATOM = Atom.make(null).pipe(Atom.withLabel("mobile-restart-notice-queue:none"));

/**
 * The thread's server waits to restart (see `t3_restart_request`), so its sends queue. Lists this
 * thread's messages that send after the restart, as the desktop shows them above its composer.
 */
export function RestartPendingNotice(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const m = useMessages();
  const request = useRestartRequest(props.environmentId);
  // The queue is derived only while a restart is pending.
  const queue = useAtomValue(
    request === null
      ? NO_QUEUE_ATOM
      : environmentThreadDetails.queueWorkflowAtom({
          environmentId: props.environmentId,
          threadId: props.threadId,
        }),
  );
  const cancel = useAtomCommand(serverEnvironment.cancelRestartRequest, {
    label: "cancel restart",
    reportFailure: false,
  });
  const permitted = useAtomValue(
    serverEnvironment.cancelRestartRequest.permissionAtom(props.environmentId),
  );
  const [cancelling, setCancelling] = useState(false);
  if (request === null) return null;
  const waiting = messagesWaitingForRestart(queue?.queuedRuns ?? []);
  const listed = waiting.slice(0, LISTED_MESSAGES);

  const cancelRestart = async () => {
    setCancelling(true);
    const result = await cancel({ environmentId: props.environmentId, input: {} });
    setCancelling(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt("Could not cancel the restart"),
        errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt("Try again."),
      );
    }
  };

  return (
    <View
      accessibilityRole="summary"
      className="mx-3 mb-2 flex-row gap-3 rounded-xl border border-border bg-card p-3"
    >
      <View className="pt-0.5">
        <SymbolView
          name="arrow.clockwise"
          size={16}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-t3-medium text-sm text-foreground">
          {gt("T3 will restart when running turns finish")}
        </Text>
        <Text className="text-sm text-foreground-muted">
          {gt("{reason}. New messages queue and send after the restart.", {
            reason: request.reason,
          })}
        </Text>
        {waiting.length > 0 ? (
          <View accessibilityRole="list" className="gap-0.5 pt-1">
            <Text className="font-t3-medium text-xs text-foreground-muted">
              {gt(
                "{count, plural, one {{count} message waits for the restart} other {{count} messages wait for the restart}}",
                { count: waiting.length },
              )}
            </Text>
            {listed.map(({ run, text, attachments }) => (
              <Text key={run.id} className="text-sm text-foreground" numberOfLines={1}>
                {queuedMessageDisplayText(text) ||
                  (attachments.length > 0 ? gt("Attachments") : gt("Queued message"))}
              </Text>
            ))}
            {waiting.length > listed.length ? (
              <Text className="text-xs text-foreground-muted">
                {gt("and {count} more", { count: waiting.length - listed.length })}
              </Text>
            ) : null}
          </View>
        ) : null}
        {permitted ? (
          <View className="pt-1">
            <Button
              size="compact"
              label={gt("Cancel restart")}
              loading={cancelling}
              onPress={() => void cancelRestart()}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}
