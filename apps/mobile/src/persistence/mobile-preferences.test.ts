import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { beforeEach, vi } from "vite-plus/test";

const { values } = vi.hoisted(() => ({ values: new Map<string, string>() }));

// No database: preferences fall back to secure storage, which keeps them across launches here.
vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: vi.fn(async () => {
    throw new Error("no database in tests");
  }),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => values.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => void values.set(key, value)),
  deleteItemAsync: vi.fn(async (key: string) => void values.delete(key)),
}));

import * as MobileDatabase from "./mobile-database";
import * as MobilePreferences from "./mobile-preferences";
import * as MobileSecureStorage from "./mobile-secure-storage";

/** A fresh store over the same saved values, as after a relaunch. */
const launch = MobilePreferences.MobilePreferencesStore.pipe(
  Effect.provide(
    MobilePreferences.layer.pipe(
      Layer.provide(Layer.mergeAll(MobileDatabase.layer, MobileSecureStorage.layer)),
    ),
  ),
);

beforeEach(() => values.clear());

describe("voice mode action sounds preference", () => {
  it.effect("is unset, so the sounds play, until it is changed", () =>
    Effect.gen(function* () {
      const store = yield* launch;
      expect((yield* store.load).voiceModeCuesMuted).toBeUndefined();
    }),
  );

  it.effect("is remembered across launches, muted and unmuted", () =>
    Effect.gen(function* () {
      yield* (yield* launch).savePatch({ voiceModeCuesMuted: true });
      expect((yield* (yield* launch).load).voiceModeCuesMuted).toBe(true);

      yield* (yield* launch).savePatch({ voiceModeCuesMuted: false });
      expect((yield* (yield* launch).load).voiceModeCuesMuted).toBe(false);
    }),
  );
});

describe("voice mode Action button window preference", () => {
  it.effect("is remembered across launches, and a value out of range is dropped", () =>
    Effect.gen(function* () {
      yield* (yield* launch).savePatch({ voiceModeActionButtonWindow: 1500 });
      expect((yield* (yield* launch).load).voiceModeActionButtonWindow).toBe(1500);

      yield* (yield* launch).savePatch({ voiceModeActionButtonWindow: 60_000 });
      expect((yield* (yield* launch).load).voiceModeActionButtonWindow).toBeUndefined();
    }),
  );
});

describe("microphone chip place preference", () => {
  it.effect("is unset until the chip is first moved, then remembered across launches", () =>
    Effect.gen(function* () {
      expect((yield* (yield* launch).load).microphoneChipPlace).toBeUndefined();

      yield* (yield* launch).savePatch({ microphoneChipPlace: { side: "left", height: 0.3 } });
      expect((yield* (yield* launch).load).microphoneChipPlace).toEqual({
        side: "left",
        height: 0.3,
      });
    }),
  );

  it.effect("drops a saved place that is not one", () =>
    Effect.gen(function* () {
      yield* (yield* launch).savePatch({
        microphoneChipPlace: { side: "middle", height: 0.3 } as never,
      });
      expect((yield* (yield* launch).load).microphoneChipPlace).toBeUndefined();
    }),
  );
});
