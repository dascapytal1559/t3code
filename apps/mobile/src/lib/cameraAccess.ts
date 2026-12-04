import { msg } from "gt-react-native";
import { Linking } from "react-native";

import * as Dialog from "../components/ui/Dialog";
import { m } from "../i18n/messages";

export function alertCameraAccessDenied(): void {
  Dialog.alert(
    m(msg("Camera access needed")),
    m(msg("Camera access was denied for this app. Open Settings to enable it.")),
    [
      { text: m(msg("Cancel")), style: "cancel" },
      { text: m(msg("Open Settings")), onPress: () => void Linking.openSettings() },
    ],
  );
}

/**
 * Asks only while the system can still ask. A refusal given in that prompt needs no alert on top;
 * a refusal from before points to Settings, the only place it can be undone.
 */
export async function ensureCameraAccess(): Promise<boolean> {
  const { getCameraPermissionsAsync, requestCameraPermissionsAsync } =
    await import("expo-image-picker");
  const current = await getCameraPermissionsAsync();
  if (current.granted) return true;
  if (current.canAskAgain) return (await requestCameraPermissionsAsync()).granted;
  alertCameraAccessDenied();
  return false;
}
