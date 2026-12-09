import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { part, plural, T, useGT, Var } from "gt-react";
import { useState } from "react";

import { m as resolveMessage } from "../../i18n/messages";
import { useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Apple names the download `AuthKey_<key id>.p8`. */
function keyIdFromPath(path: string): string {
  return /AuthKey_([A-Z0-9]{10})\.p8$/.exec(path.trim())?.[1] ?? "";
}

/**
 * Fork: this computer's push sender for T3 Fork. Pushes go from this server straight to Apple,
 * signed with an APNs key from the user's own Apple team; see fork/README.md. Every row reads and
 * writes this computer's server, whatever the Settings scope selector points at.
 */
export function PhoneNotificationSettings() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId === null ? null : <PhonePushRows environmentId={environmentId} />;
}

/** "Restore defaults" for the phone alert switch, on the same server the switch reads and writes. */
export function usePhoneStateAlertsRestore() {
  const environmentId = usePrimaryEnvironmentId();
  const configs = useServerConfigs();
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const stateAlerts =
    environmentId === null
      ? undefined
      : configs.get(environmentId)?.settings.phoneThreadStateAlerts;
  const dirty =
    canWriteSettings &&
    stateAlerts !== undefined &&
    stateAlerts !== DEFAULT_SERVER_SETTINGS.phoneThreadStateAlerts;
  const restore = () => {
    if (!dirty || environmentId === null) return;
    void updateSettings({
      environmentId,
      input: {
        patch: { phoneThreadStateAlerts: DEFAULT_SERVER_SETTINGS.phoneThreadStateAlerts },
      },
    });
  };
  return { dirty, restore };
}

function PhonePushRows({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const statusResult = useAtomValue(
    serverEnvironment.phonePushStatus({ environmentId, input: {} }),
  );
  const status = AsyncResult.isSuccess(statusResult) ? statusResult.value : null;
  const stateAlerts = (useServerConfigs().get(environmentId)?.settings ?? DEFAULT_SERVER_SETTINGS)
    .phoneThreadStateAlerts;
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const setKey = useAtomCommand(serverEnvironment.setPhonePushKey);
  const sendTest = useAtomCommand(serverEnvironment.sendPhonePushTest);
  const unregister = useAtomCommand(serverEnvironment.unregisterPhonePushDevice);
  const [editing, setEditing] = useState(false);
  const [keyFilePath, setKeyFilePath] = useState("");
  const [keyId, setKeyId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [busy, setBusy] = useState(false);

  const reportFailure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure") return;
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(error, resolveMessage) ?? undefined,
    });
  };

  const saveKey = async () => {
    setBusy(true);
    const result = await setKey({
      environmentId,
      input: {
        key: {
          keyFilePath: keyFilePath.trim(),
          keyId: (keyId.trim() || keyIdFromPath(keyFilePath)).toUpperCase(),
          teamId: teamId.trim().toUpperCase(),
        },
      },
    });
    setBusy(false);
    if (result._tag === "Success") setEditing(false);
    else reportFailure(gt`Could not save the key`, result);
  };

  const test = async () => {
    setBusy(true);
    const result = await sendTest({ environmentId, input: {} });
    setBusy(false);
    if (result._tag !== "Success") return reportFailure(gt`Could not send the test`, result);
    const { delivered, failures } = result.value;
    toastManager.add({
      type: failures.length === 0 ? "success" : "warning",
      title:
        failures.length === 0
          ? gt`Sent to ${plural({ count: delivered }, { one: part`${{ count: delivered }} phone`, other: part`${{ count: delivered }} phones` })}`
          : gt`${plural({ count: failures.length }, { one: part`${{ count: failures.length }} phone`, other: part`${{ count: failures.length }} phones` })} didn't get it`,
      description: failures.map((failure) => `${failure.device}: ${failure.reason}`).join("\n"),
    });
  };

  const key = status?.key ?? null;
  const devices = status?.devices ?? [];
  const keyFormValid =
    keyFilePath.trim().length > 0 &&
    /^[A-Z0-9]{10}$/i.test(keyId.trim() || keyIdFromPath(keyFilePath)) &&
    /^[A-Z0-9]{10}$/i.test(teamId.trim());

  return (
    <>
      <SettingsRow
        {...setting("phone-push-key")}
        description={
          key ? (
            <T>
              Key <Var>{key.keyId}</Var> from team <Var>{key.teamId}</Var>. This computer signs each
              alert and sends it to Apple, which delivers it to your phone anywhere.
            </T>
          ) : (
            <T>
              Needed to alert T3 Fork on your phone. Create an Apple Push Notifications key in your
              Apple developer account, then give its downloaded .p8 file here.
            </T>
          )
        }
        control={
          editing ? null : (
            <div className="flex gap-2">
              {key ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || devices.length === 0}
                    onClick={() => void test()}
                  >
                    {gt`Send test`}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void setKey({ environmentId, input: { key: null } })}
                  >
                    {gt({ context: "verb, remove the key" })`Remove`}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={status === null}
                  onClick={() => setEditing(true)}
                >
                  {gt`Set key…`}
                </Button>
              )}
            </div>
          )
        }
      >
        {editing ? (
          <div className="grid gap-2 pt-2 sm:grid-cols-[1fr_9rem_9rem_auto]">
            <Input
              size="sm"
              value={keyFilePath}
              placeholder="~/Downloads/AuthKey_XXXXXXXXXX.p8"
              aria-label={gt`Path to the .p8 file on this computer`}
              onChange={(event) => setKeyFilePath(event.target.value)}
            />
            <Input
              size="sm"
              value={keyId}
              placeholder={keyIdFromPath(keyFilePath) || gt`Key ID`}
              aria-label={gt`Key ID`}
              onChange={(event) => setKeyId(event.target.value)}
            />
            <Input
              size="sm"
              value={teamId}
              placeholder={gt`Team ID`}
              aria-label={gt`Team ID`}
              onChange={(event) => setTeamId(event.target.value)}
            />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || !keyFormValid} onClick={() => void saveKey()}>
                {gt`Save`}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
                {gt`Cancel`}
              </Button>
            </div>
          </div>
        ) : null}
      </SettingsRow>
      <SettingsRow
        {...setting("phone-push-devices")}
        description={
          devices.length === 0
            ? gt`None yet. Open T3 Fork on your phone while it is connected to this computer and allow notifications.`
            : gt`Phones that receive this computer's alerts. A phone you remove here comes back when it next connects, unless phone alerts are off in its Settings.`
        }
      >
        {devices.length > 0 ? (
          <ul className="space-y-1 pt-2">
            {devices.map((device) => (
              <li key={device.deviceId} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate text-foreground">
                  {device.label || device.deviceId}
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    void unregister({ environmentId, input: { deviceId: device.deviceId } })
                  }
                >
                  {gt({ context: "verb, remove the phone" })`Remove`}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </SettingsRow>
      <SettingsRow
        {...setting("phone-thread-state-alerts")}
        description={gt`Off: only threads you mark with Alert my phone reach it, with each reply. On: every thread also alerts when it needs approval or an answer, finishes, or fails.`}
        control={
          <Switch
            checked={stateAlerts}
            disabled={!canWriteSettings}
            onCheckedChange={(checked) =>
              void updateSettings({
                environmentId,
                input: { patch: { phoneThreadStateAlerts: checked } },
              })
            }
            aria-label={gt`Phone alerts for every thread`}
          />
        }
      />
    </>
  );
}
