import { DEFAULT_SERVER_SETTINGS, EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { PhoneNotificationSettings } from "./PhoneNotificationSettings";

const localId = EnvironmentId.make("local");

const state = vi.hoisted(() => ({
  updateSettings: vi.fn(async () => ({ _tag: "Success" }) as const),
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => localId) as never,
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: (() =>
    new Map([
      [localId, { settings: { ...DEFAULT_SERVER_SETTINGS, phoneThreadStateAlerts: true } }],
    ])) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.updateSettings) as never,
}));
// The Settings scope selector points at another server, whose switch is off.
vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: (() => false) as never,
  useUpdateScopedSettings: (() => state.updateSettings) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (() => true) as never,
}));

describe("PhoneNotificationSettings", () => {
  // The key and phone rows belong to this computer's server, so the switch beside them does too.
  it("reads and writes the same server as the key and phone rows", async () => {
    await using screen = await render(<PhoneNotificationSettings />);
    const toggle = screen.getByRole("switch", { name: "Phone alerts for every thread" });

    await expect.element(toggle).toBeChecked();
    await toggle.click();
    expect(state.updateSettings).toHaveBeenCalledWith({
      environmentId: localId,
      input: { patch: { phoneThreadStateAlerts: false } },
    });
  });
});
