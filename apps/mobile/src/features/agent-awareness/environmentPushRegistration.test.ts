import { expect, it, vi } from "vite-plus/test";
import type { EnvironmentId } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

const mocks = vi.hoisted(() => ({
  phoneAlertsEnabled: true,
  tokenUnavailable: false,
  deviceIdUnreadable: false,
  calls: [] as Array<{ readonly command: string; readonly environmentId?: string }>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("expo-constants", () => ({
  default: { deviceName: "Test iPhone", expoConfig: { ios: { bundleIdentifier: "app.test" } } },
}));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: async () => ({ granted: true }),
  getDevicePushTokenAsync: async () => {
    if (mocks.tokenUnavailable) throw new Error("Apple's push service cannot be reached.");
    return { data: "push-token" };
  },
  addPushTokenListener: () => ({ remove: () => undefined }),
}));
vi.mock("../../lib/runtime", () => ({
  runtime: { runPromise: async () => ({ type: "granted" }) },
}));
vi.mock("../../persistence/imperative", () => ({
  loadPreferences: async () => ({ phoneAlertsEnabled: mocks.phoneAlertsEnabled }),
  loadOrCreateAgentAwarenessDeviceId: async () => {
    if (mocks.deviceIdUnreadable) throw new Error("The device id could not be read.");
    return "device-1";
  },
}));
vi.mock("../../state/preferences", () => ({ saveMobilePreferences: "save" }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    registerPhonePushDevice: "register",
    unregisterPhonePushDevice: "unregister",
  },
}));
vi.mock("../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return { connectedEnvironmentIdsAtom: Atom.make<ReadonlyArray<string>>([]) };
});
vi.mock("../cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("./capabilities", () => ({ supportsAgentAwarenessPush: () => true }));
vi.mock("./notificationPermissions", () => ({ requestAgentNotificationPermission: null }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  runAtomCommand: async (
    _registry: unknown,
    command: string,
    input: { readonly environmentId?: string; readonly phoneAlertsEnabled?: boolean },
  ) => {
    if (command === "save") mocks.phoneAlertsEnabled = input.phoneAlertsEnabled ?? true;
    else mocks.calls.push({ command, environmentId: input.environmentId });
    return { _tag: "Success", value: { keyConfigured: true } };
  },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { connectedEnvironmentIdsAtom as connectedAtom } from "../../state/presentation";
import {
  installEnvironmentPushRegistration,
  setPhoneAlertsEnabled,
} from "./environmentPushRegistration";

// The mock above makes it writable; the app derives it from live connections.
const connectedEnvironmentIdsAtom = connectedAtom as unknown as Atom.Writable<
  ReadonlyArray<EnvironmentId>
>;
const desk = "environment-desk" as EnvironmentId;
const laptop = "environment-laptop" as EnvironmentId;

it("removes the phone from a computer that was offline when alerts went off", async () => {
  const uninstall = installEnvironmentPushRegistration();
  appAtomRegistry.set(connectedEnvironmentIdsAtom, [desk]);
  // The switch syncs on the same queue as every connection change, so awaiting it drains them.
  expect(await setPhoneAlertsEnabled(true)).toBe("done");
  expect(await setPhoneAlertsEnabled(false)).toBe("done");
  expect(mocks.calls).toEqual([
    { command: "register", environmentId: desk },
    { command: "unregister", environmentId: desk },
  ]);

  mocks.calls.length = 0;
  appAtomRegistry.set(connectedEnvironmentIdsAtom, [desk, laptop]);
  await setPhoneAlertsEnabled(false);
  expect(mocks.calls).toEqual([{ command: "unregister", environmentId: laptop }]);
  uninstall();
});

it("keeps the phone on its computers when it cannot read its push token", async () => {
  const uninstall = installEnvironmentPushRegistration();
  appAtomRegistry.set(connectedEnvironmentIdsAtom, [desk]);
  mocks.calls.length = 0;
  expect(await setPhoneAlertsEnabled(true)).toBe("done");
  expect(mocks.calls).toEqual([{ command: "register", environmentId: desk }]);

  mocks.tokenUnavailable = true;
  expect(await setPhoneAlertsEnabled(true)).toBe("done");
  mocks.tokenUnavailable = false;
  expect(mocks.calls).toEqual([{ command: "register", environmentId: desk }]);
  uninstall();
});

it("removes the phone from a computer it unpairs before it has read its own registration", async () => {
  vi.resetModules();
  const fresh = await import("./environmentPushRegistration");
  mocks.calls.length = 0;
  await fresh.forgetPhonePushEnvironment(desk);
  expect(mocks.calls).toEqual([{ command: "unregister", environmentId: desk }]);
});

it("still lets a computer be removed when the phone cannot read its device id", async () => {
  vi.resetModules();
  const fresh = await import("./environmentPushRegistration");
  mocks.calls.length = 0;
  mocks.deviceIdUnreadable = true;
  await expect(fresh.forgetPhonePushEnvironment(desk)).resolves.toBeUndefined();
  mocks.deviceIdUnreadable = false;
  expect(mocks.calls).toEqual([]);
});

it("skips a sync a locked phone cannot read its device id for, and finishes it on the next", async () => {
  vi.resetModules();
  const fresh = await import("./environmentPushRegistration");
  const registry = (await import("../../state/atom-registry")).appAtomRegistry;
  const connected = (await import("../../state/presentation"))
    .connectedEnvironmentIdsAtom as unknown as Atom.Writable<ReadonlyArray<EnvironmentId>>;
  mocks.calls.length = 0;
  mocks.phoneAlertsEnabled = false;
  mocks.deviceIdUnreadable = true;
  const uninstall = fresh.installEnvironmentPushRegistration();
  // A connection change syncs without anyone awaiting it; a rejection here was unhandled.
  registry.set(connected, [desk]);
  expect(await fresh.setPhoneAlertsEnabled(false)).toBe("done");
  expect(mocks.calls).toEqual([]);

  mocks.deviceIdUnreadable = false;
  expect(await fresh.setPhoneAlertsEnabled(false)).toBe("done");
  expect(mocks.calls).toEqual([{ command: "unregister", environmentId: desk }]);
  uninstall();
  mocks.phoneAlertsEnabled = true;
});
