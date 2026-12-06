import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Notifications from "expo-notifications";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import { mobilePreferencesAtom } from "../../state/preferences";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  environmentPushStatesAtom,
  type EnvironmentPushState,
  setPhoneAlertsEnabled,
} from "../agent-awareness/environmentPushRegistration";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

const permissionGrantedAtom = makePermissionStatusAtom<boolean | null>({
  label: "mobile:phone-alerts-permission",
  initial: null,
  read: async () => {
    const result = await settlePromise(() => Notifications.getPermissionsAsync());
    return result._tag === "Success" && result.value.granted;
  },
});

/**
 * Fork: Notifications in a build without T3 Connect. Each paired computer pushes to this phone
 * through Apple itself; see features/agent-awareness/environmentPushRegistration.ts.
 */
export function PhoneAlertsSettingsScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const permissionGranted = useAtomValue(permissionGrantedAtom);
  const setPermissionGranted = useAtomSet(permissionGrantedAtom);
  const states = useAtomValue(environmentPushStatesAtom);
  const connected = useAtomValue(connectedEnvironmentIdsAtom);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const [busy, setBusy] = useState(false);
  const preferenceOn =
    AsyncResult.isSuccess(preferences) && preferences.value.phoneAlertsEnabled !== false;
  const enabled = preferenceOn && permissionGranted === true;

  const change = async (next: boolean) => {
    setBusy(true);
    const result = await settlePromise(() => setPhoneAlertsEnabled(next));
    setBusy(false);
    if (result._tag === "Failure" || result.value === "failed") {
      Dialog.alert(gt`Couldn't change phone alerts`, gt`Try again in a moment.`);
      return;
    }
    if (result.value === "done") {
      if (next) setPermissionGranted(true);
      return;
    }
    setPermissionGranted(false);
    if (result.value === "blocked") {
      Dialog.alert(
        gt`Notifications are off`,
        gt`Notifications were denied for this app. Open Settings to allow them.`,
        [
          { text: gt`Cancel`, style: "cancel" },
          { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
        ],
      );
    }
  };

  const describe = (environmentId: EnvironmentId, state: EnvironmentPushState | undefined) => {
    if (!connected.includes(environmentId)) return gt`Not connected`;
    if (state === undefined) return gt`Connecting…`;
    if (state.status === "failed") return gt`Couldn't register this phone`;
    return state.keyConfigured
      ? gt`Sends alerts`
      : gt`Waiting for a push key in this computer's Settings`;
  };

  return (
    <SettingsScreen title={gt`Notifications`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-screen-edge pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          title={gt`Phone alerts`}
          footer={gt`Threads you mark with Alert my phone send you each reply. Your computer can also alert you when any thread needs you; turn that on in its Settings.`}
        >
          <SettingsSwitchRow
            icon="bell.badge"
            label={gt`Phone alerts`}
            subtitle={gt`Your paired computers send alerts straight to this phone.`}
            disabled={busy || permissionGranted === null || !AsyncResult.isSuccess(preferences)}
            value={enabled}
            onValueChange={(next) => void change(next)}
          />
        </SettingsSection>
        {enabled && Object.keys(savedConnectionsById).length > 0 ? (
          <SettingsSection title={gt`Computers`}>
            {Object.values(savedConnectionsById).map((connection) => (
              <View key={connection.environmentId}>
                <ListRowLayout
                  icon="desktopcomputer"
                  label={connection.environmentLabel}
                  description={describe(
                    connection.environmentId,
                    states.get(connection.environmentId),
                  )}
                />
              </View>
            ))}
          </SettingsSection>
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}
