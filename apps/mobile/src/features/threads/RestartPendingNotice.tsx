import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useRestartRequest } from "../../state/restart-request";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** The thread's server waits to restart (see `t3_restart_request`), so its sends queue. */
export function RestartPendingNotice(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const request = useRestartRequest(props.environmentId);
  const cancel = useAtomCommand(serverEnvironment.cancelRestartRequest, {
    label: "cancel restart",
    reportFailure: false,
  });
  const permitted = useAtomValue(
    serverEnvironment.cancelRestartRequest.permissionAtom(props.environmentId),
  );
  const [cancelling, setCancelling] = useState(false);
  if (request === null) return null;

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
