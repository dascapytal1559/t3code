import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, PhonePushDeviceRegistration } from "@t3tools/contracts";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Atom } from "effect/reactivity";
import { AppState, Platform } from "react-native";

import { runtime } from "../../lib/runtime";
import { loadOrCreateAgentAwarenessDeviceId, loadPreferences } from "../../persistence/imperative";
import { appAtomRegistry } from "../../state/atom-registry";
import { saveMobilePreferences } from "../../state/preferences";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { supportsAgentAwarenessPush } from "./capabilities";
import { requestAgentNotificationPermission } from "./notificationPermissions";
import { resolveApsEnvironment } from "./registrationPayload";

/**
 * Fork: a build without T3 Connect has no relay, so the phone hands its APNs device token to
 * each connected environment, whose server pushes to Apple itself. Upstream's relay path in
 * remoteRegistration.ts stays as it is; see fork/README.md.
 */
export function phonePushThroughEnvironments(): boolean {
  return Platform.OS === "ios" && supportsAgentAwarenessPush() && !hasCloudPublicConfig();
}

export type EnvironmentPushState =
  | { readonly status: "registered"; readonly keyConfigured: boolean }
  | { readonly status: "failed" };

export const environmentPushStatesAtom = Atom.make<
  ReadonlyMap<EnvironmentId, EnvironmentPushState>
>(new Map()).pipe(Atom.keepAlive, Atom.withLabel("mobile:environment-push-states"));

function setEnvironmentPushState(
  environmentId: EnvironmentId,
  state: EnvironmentPushState | null,
): void {
  const next = new Map(appAtomRegistry.get(environmentPushStatesAtom));
  if (state === null) next.delete(environmentId);
  else next.set(environmentId, state);
  appAtomRegistry.set(environmentPushStatesAtom, next);
}

let registration: PhonePushDeviceRegistration | null = null;
// Overlapping triggers (connect, foreground, token rotation) run one at a time.
let queue: Promise<void> = Promise.resolve();
const schedule = (task: () => Promise<void>): Promise<void> => {
  queue = queue.then(task, task);
  return queue;
};

/** Null only when alerts are off or not allowed; throws when the phone cannot tell. */
async function readRegistration(): Promise<PhonePushDeviceRegistration | null> {
  const preferences = await loadPreferences();
  if (preferences.phoneAlertsEnabled === false) return null;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return null;
  const token = await Notifications.getDevicePushTokenAsync();
  const bundleId = Constants.expoConfig?.ios?.bundleIdentifier?.trim();
  if (typeof token.data !== "string" || !bundleId) {
    throw new Error("This build cannot receive pushes from Apple.");
  }
  return {
    deviceId: await loadOrCreateAgentAwarenessDeviceId(),
    label: Constants.deviceName?.trim() || "iPhone",
    bundleId,
    apsEnvironment: resolveApsEnvironment(Constants.expoConfig?.extra?.appVariant),
    pushToken: token.data,
  };
}

async function registerWith(
  environmentId: EnvironmentId,
  input: PhonePushDeviceRegistration,
): Promise<void> {
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.registerPhonePushDevice,
    { environmentId, input },
    { reportFailure: false },
  );
  setEnvironmentPushState(
    environmentId,
    result._tag === "Success"
      ? { status: "registered", keyConfigured: result.value.keyConfigured }
      : { status: "failed" },
  );
}

async function unregisterFrom(environmentId: EnvironmentId, deviceId: string): Promise<boolean> {
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.unregisterPhonePushDevice,
    { environmentId, input: { deviceId } },
    { reportFailure: false },
  );
  setEnvironmentPushState(environmentId, null);
  return result._tag === "Success";
}

// While alerts are off: connected environments this phone has been removed from.
let unregisteredFrom = new Set<EnvironmentId>();

/**
 * Registers with every connected environment that does not yet have this token, or, while alerts
 * are off, removes this phone from each one, including one that was offline when they went off.
 */
function sync(): Promise<void> {
  return schedule(async () => {
    try {
      await syncNow();
    } catch (error) {
      // Such as a Keychain read refused while the phone is locked and audio keeps the app
      // running; the next connection change or return to the foreground syncs again.
      console.warn("[phone-push] skipped a registration sync", error);
    }
  });
}

async function syncNow(): Promise<void> {
  const next = await readRegistration();
  const changed =
    next?.pushToken !== registration?.pushToken || next?.deviceId !== registration?.deviceId;
  const connected = appAtomRegistry.get(connectedEnvironmentIdsAtom);
  if (next === null) {
    const deviceId = registration?.deviceId ?? (await loadOrCreateAgentAwarenessDeviceId());
    registration = null;
    unregisteredFrom = new Set([...unregisteredFrom].filter((id) => connected.includes(id)));
    await Promise.all(
      connected
        .filter((environmentId) => !unregisteredFrom.has(environmentId))
        .map(async (environmentId) => {
          if (await unregisterFrom(environmentId, deviceId)) unregisteredFrom.add(environmentId);
        }),
    );
    appAtomRegistry.set(environmentPushStatesAtom, new Map());
    return;
  }
  registration = next;
  unregisteredFrom = new Set();
  const states = appAtomRegistry.get(environmentPushStatesAtom);
  for (const [environmentId] of states) {
    if (!connected.includes(environmentId)) setEnvironmentPushState(environmentId, null);
  }
  await Promise.all(
    connected
      .filter((environmentId) => changed || states.get(environmentId)?.status !== "registered")
      .map((environmentId) => registerWith(environmentId, next)),
  );
}

/** The Settings switch. Off removes this phone from every connected environment. */
export async function setPhoneAlertsEnabled(
  enabled: boolean,
): Promise<"done" | "denied" | "blocked" | "failed"> {
  if (enabled) {
    const permission = await runtime.runPromise(requestAgentNotificationPermission);
    if (permission.type !== "granted") {
      return permission.type === "denied" && !permission.canAskAgain ? "blocked" : "denied";
    }
  }
  const saved = await runAtomCommand(appAtomRegistry, saveMobilePreferences, {
    phoneAlertsEnabled: enabled,
  });
  if (saved._tag !== "Success") return "failed";
  await sync();
  return "done";
}

const FORGET_TIMEOUT_MS = 3_000;

/** Unpairing removes this phone from that environment first, if it can; it never fails. */
export async function forgetPhonePushEnvironment(environmentId: EnvironmentId): Promise<void> {
  if (!phonePushThroughEnvironments()) return;
  await Promise.race([
    schedule(async () => {
      const deviceId = registration?.deviceId ?? (await loadOrCreateAgentAwarenessDeviceId());
      await unregisterFrom(environmentId, deviceId);
    }).catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, FORGET_TIMEOUT_MS)),
  ]);
}

export function installEnvironmentPushRegistration(): () => void {
  if (!phonePushThroughEnvironments()) return () => undefined;
  const unsubscribeConnections = appAtomRegistry.subscribe(
    connectedEnvironmentIdsAtom,
    () => void sync(),
    { immediate: true },
  );
  // Returning from iOS Settings may have granted permission.
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") void sync();
  });
  const tokenRotation = Notifications.addPushTokenListener(() => void sync());
  return () => {
    unsubscribeConnections();
    appState.remove();
    tokenRotation.remove();
  };
}
