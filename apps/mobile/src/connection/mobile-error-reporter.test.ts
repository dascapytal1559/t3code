import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MOBILE_ERROR_REPORTS_MAX_PER_CALL,
  type MobileErrorReport,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

vi.mock("expo-application", () => ({ nativeApplicationVersion: null, nativeBuildVersion: null }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
vi.mock("expo-file-system", () => ({ Directory: vi.fn(), File: vi.fn(), Paths: {} }));
vi.mock("react-native", () => ({ Platform: { OS: "ios", Version: "26.1" } }));

import type { MobileErrorStore } from "../features/observability/mobile-error-store";
import { sendSavedMobileErrors } from "./mobile-error-reporter";

const report = (id: string): MobileErrorReport => ({
  id,
  kind: "error",
  fatal: false,
  message: `error ${id}`,
  stack: null,
  occurredAt: "2026-12-04T09:30:00.000Z",
  appVersion: null,
  build: null,
  platform: "ios",
  osVersion: null,
  screen: null,
});

function memoryStore(entries: Array<{ name: string; text: string }>) {
  const files = new Map(entries.map((entry) => [entry.name, entry.text]));
  const store: MobileErrorStore = {
    list: () => [...files.keys()].sort().map((name) => ({ name, text: files.get(name)! })),
    remove: (name) => void files.delete(name),
  };
  return { files, store };
}

const saved = (count: number) =>
  Array.from({ length: count }, (_, index) => {
    const id = String(index).padStart(3, "0");
    return { name: `${id}.json`, text: JSON.stringify(report(id)) };
  });

const offline = EnvironmentId.make("offline");
const home = EnvironmentId.make("home");

describe("sendSavedMobileErrors", () => {
  it.effect("sends oldest first in capped batches and deletes only what was taken", () =>
    Effect.gen(function* () {
      const { files, store } = memoryStore(saved(MOBILE_ERROR_REPORTS_MAX_PER_CALL + 5));
      const calls: Array<{ environmentId: EnvironmentId; ids: string[] }> = [];
      const left = yield* sendSavedMobileErrors(
        store,
        [offline, home],
        (environmentId, reports) => {
          calls.push({ environmentId, ids: reports.map((entry) => entry.id) });
          return environmentId === offline ? Effect.fail("not connected") : Effect.void;
        },
      );

      expect(left).toBe(false);
      expect(files.size).toBe(0);
      expect(calls.map((call) => [call.environmentId, call.ids.length])).toEqual([
        [offline, MOBILE_ERROR_REPORTS_MAX_PER_CALL],
        [home, MOBILE_ERROR_REPORTS_MAX_PER_CALL],
        [offline, 5],
        [home, 5],
      ]);
      expect(calls[1]!.ids[0]).toBe("000");
    }),
  );

  it.effect("keeps everything when no environment takes the reports", () =>
    Effect.gen(function* () {
      const { files, store } = memoryStore(saved(3));
      const left = yield* sendSavedMobileErrors(store, [offline], () => Effect.interrupt);
      expect(left).toBe(true);
      expect(files.size).toBe(3);
    }),
  );

  it.effect("drops files that do not hold a report instead of retrying them forever", () =>
    Effect.gen(function* () {
      const { files, store } = memoryStore([
        { name: "000.json", text: "{truncated" },
        ...saved(2).map((entry, index) => ({ ...entry, name: `00${index + 1}.json` })),
      ]);
      const sent: string[] = [];
      const left = yield* sendSavedMobileErrors(store, [home], (_environmentId, reports) => {
        sent.push(...reports.map((entry) => entry.id));
        return Effect.void;
      });
      expect(left).toBe(false);
      expect(sent).toEqual(["000", "001"]);
      expect(files.size).toBe(0);
    }),
  );
});
