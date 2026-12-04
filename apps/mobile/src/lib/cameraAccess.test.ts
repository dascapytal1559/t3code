import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  request: vi.fn(),
  alert: vi.fn(),
  openSettings: vi.fn(),
}));

vi.mock("expo-image-picker", () => ({
  getCameraPermissionsAsync: mocks.get,
  requestCameraPermissionsAsync: mocks.request,
}));
vi.mock("react-native", () => ({ Linking: { openSettings: mocks.openSettings } }));
vi.mock("../components/ui/Dialog", () => ({ alert: mocks.alert }));

import { ensureCameraAccess } from "./cameraAccess";

describe("ensureCameraAccess", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.request.mockReset();
    mocks.alert.mockReset();
    mocks.openSettings.mockReset();
  });

  it("opens straight away once access was given", async () => {
    mocks.get.mockResolvedValue({ granted: true, canAskAgain: true });

    await expect(ensureCameraAccess()).resolves.toBe(true);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("asks on first use and takes the answer without an alert on top", async () => {
    mocks.get.mockResolvedValue({ granted: false, canAskAgain: true });
    mocks.request.mockResolvedValue({ granted: false, canAskAgain: false });

    await expect(ensureCameraAccess()).resolves.toBe(false);
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(mocks.alert).not.toHaveBeenCalled();
  });

  it("points an earlier refusal to Settings instead of failing silently", async () => {
    mocks.get.mockResolvedValue({ granted: false, canAskAgain: false });

    await expect(ensureCameraAccess()).resolves.toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.alert).toHaveBeenCalledWith(
      "Camera access needed",
      "Camera access was denied for this app. Open Settings to enable it.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Open Settings", onPress: expect.any(Function) },
      ],
    );
    mocks.alert.mock.calls[0]?.[2][1].onPress();
    expect(mocks.openSettings).toHaveBeenCalledOnce();
  });
});
