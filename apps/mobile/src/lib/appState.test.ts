import { describe, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  enabled: false,
  listeners: new Set<(enabled: boolean) => void>(),
  appStateListeners: new Set<(state: string) => void>(),
}));

vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (state: string) => void) => {
      native.appStateListeners.add(listener);
      return { remove: () => native.appStateListeners.delete(listener) };
    },
  },
  AccessibilityInfo: {
    addEventListener: (_event: string, listener: (enabled: boolean) => void) => {
      native.listeners.add(listener);
      return { remove: () => native.listeners.delete(listener) };
    },
    isReduceMotionEnabled: () => Promise.resolve(native.enabled),
  },
}));

import { minuteTick } from "@t3tools/client-runtime/clock";

import { installClockWake, readReduceMotionEnabled, subscribeReduceMotion } from "./appState";

describe("clock wake", () => {
  it("brings the minute clock up to date the moment the app returns to the foreground", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-06T10:00:20.000Z") });
    const uninstall = installClockWake();
    const listener = vi.fn();
    const unsubscribe = minuteTick.subscribe(listener);
    try {
      // Backgrounded for hours: the JS timer stalled while the wall clock moved on.
      vi.setSystemTime(Date.parse("2026-12-06T14:30:45.000Z"));
      for (const notify of native.appStateListeners) notify("background");
      expect(minuteTick.getSnapshot()).toBe("2026-12-06T10:00");
      for (const notify of native.appStateListeners) notify("active");
      expect(minuteTick.getSnapshot()).toBe("2026-12-06T14:30");
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      uninstall();
      vi.useRealTimers();
    }
  });
});

describe("reduce motion store", () => {
  it("reads as reduced until the native seed lands", async () => {
    native.enabled = false;
    const unsubscribe = subscribeReduceMotion(() => undefined);
    expect(readReduceMotionEnabled()).toBe(true);
    await Promise.resolve();
    expect(readReduceMotionEnabled()).toBe(false);
    unsubscribe();
  });

  it("keeps the value current between observers without notifying again", async () => {
    // Seeded by the first test; a later observer starts from the known value.
    const onChange = vi.fn();
    subscribeReduceMotion(onChange)();
    expect(readReduceMotionEnabled()).toBe(false);

    // Changed while nobody listened: the native listener still reports it.
    for (const listener of native.listeners) listener(true);
    const unsubscribe = subscribeReduceMotion(onChange);
    expect(readReduceMotionEnabled()).toBe(true);
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
    unsubscribe();
  });
});
