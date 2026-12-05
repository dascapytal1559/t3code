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
  name: "TypeError",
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

const own = EnvironmentId.make("own");
const colleague = EnvironmentId.make("colleague");

const saved = (count: number, environmentId: EnvironmentId | null = own, from = 0) =>
  Array.from({ length: count }, (_, index) => {
    const id = String(from + index).padStart(3, "0");
    return { name: `${id}.json`, text: JSON.stringify({ environmentId, report: report(id) }) };
  });

function recordingSend(offline: ReadonlySet<EnvironmentId> = new Set()) {
  const calls: Array<{ environmentId: EnvironmentId; ids: string[] }> = [];
  const send = (environmentId: EnvironmentId, reports: ReadonlyArray<MobileErrorReport>) => {
    calls.push({ environmentId, ids: reports.map((entry) => entry.id) });
    return offline.has(environmentId) ? Effect.fail("not connected") : Effect.void;
  };
  return { calls, send };
}

describe("sendSavedMobileErrors", () => {
  it.effect("sends oldest first in capped batches and deletes only what was taken", () =>
    Effect.gen(function* () {
      const { files, store } = memoryStore(saved(MOBILE_ERROR_REPORTS_MAX_PER_CALL + 5));
      const { calls, send } = recordingSend();
      const left = yield* sendSavedMobileErrors(store, new Set([own]), send);

      expect(left).toBe(false);
      expect(files.size).toBe(0);
      expect(calls.map((call) => [call.environmentId, call.ids.length])).toEqual([
        [own, MOBILE_ERROR_REPORTS_MAX_PER_CALL],
        [own, 5],
      ]);
      expect(calls[0]!.ids[0]).toBe("000");
    }),
  );

  it.effect(
    "keeps an error raised on an offline server's screen for it, never sending it to another",
    () =>
      Effect.gen(function* () {
        const { files, store } = memoryStore([...saved(2, own), ...saved(1, colleague, 2)]);
        const { calls, send } = recordingSend(new Set([own]));
        const left = yield* sendSavedMobileErrors(store, new Set([colleague, own]), send);

        expect(left).toBe(true);
        expect(calls).toEqual([
          { environmentId: own, ids: ["000", "001"] },
          { environmentId: colleague, ids: ["002"] },
        ]);
        expect([...files.keys()]).toEqual(["000.json", "001.json"]);
      }),
  );

  it.effect(
    "drops an error whose server is no longer paired rather than sending it elsewhere",
    () =>
      Effect.gen(function* () {
        const { files, store } = memoryStore(saved(1, colleague));
        const { calls, send } = recordingSend();
        const left = yield* sendSavedMobileErrors(store, new Set([own]), send);

        expect(left).toBe(false);
        expect(calls).toEqual([]);
        expect(files.size).toBe(0);
      }),
  );

  it.effect("sends an error from a screen of no one server only to a phone's sole server", () =>
    Effect.gen(function* () {
      const alone = memoryStore(saved(1, null));
      const toOne = recordingSend();
      yield* sendSavedMobileErrors(alone.store, new Set([own]), toOne.send);
      expect(toOne.calls).toEqual([{ environmentId: own, ids: ["000"] }]);
      expect(alone.files.size).toBe(0);

      const shared = memoryStore(saved(1, null));
      const toTwo = recordingSend();
      const left = yield* sendSavedMobileErrors(
        shared.store,
        new Set([own, colleague]),
        toTwo.send,
      );
      expect(left).toBe(false);
      expect(toTwo.calls).toEqual([]);
      expect(shared.files.size).toBe(0);
    }),
  );

  it.effect("drops files that do not hold a report instead of retrying them forever", () =>
    Effect.gen(function* () {
      const { files, store } = memoryStore([
        { name: "000.json", text: "{truncated" },
        { name: "001.json", text: JSON.stringify(report("001")) },
        ...saved(1, own, 2),
      ]);
      const { calls, send } = recordingSend();
      const left = yield* sendSavedMobileErrors(store, new Set([own]), send);
      expect(left).toBe(false);
      expect(calls).toEqual([{ environmentId: own, ids: ["002"] }]);
      expect(files.size).toBe(0);
    }),
  );
});
