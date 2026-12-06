import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitsHostRefresh from "./UsageLimitsHostRefresh.ts";

/** Runs the loop for three intervals under a host and window state, counting limits reads. */
const readsOver15Minutes = (input: {
  readonly hostFree: boolean;
  readonly windowWantsProviderStatus: boolean;
}) =>
  Effect.gen(function* () {
    let reads = 0;
    const fiber = yield* UsageLimitsHostRefresh.run.pipe(
      Effect.provide(
        Layer.mergeAll(
          ServerSettings.layerTest(),
          Layer.mock(BackgroundPolicy.BackgroundPolicy)({
            shouldRunHostWork: Effect.succeed(input.hostFree),
            shouldRunScopeWork: () =>
              Effect.succeed(input.hostFree && input.windowWantsProviderStatus),
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            refreshUsageLimits: () =>
              Effect.sync(() => {
                reads += 1;
              }),
          }),
        ),
      ),
      Effect.forkChild,
    );
    yield* TestClock.adjust("15 minutes");
    yield* Fiber.interrupt(fiber);
    return reads;
  });

it.effect("reads limits every interval with no T3 window in use", () =>
  Effect.gen(function* () {
    expect(yield* readsOver15Minutes({ hostFree: true, windowWantsProviderStatus: false })).toBe(3);
  }),
);

it.effect("leaves the read to the full provider check while a window drives it", () =>
  Effect.gen(function* () {
    expect(yield* readsOver15Minutes({ hostFree: true, windowWantsProviderStatus: true })).toBe(0);
  }),
);

it.effect("pauses while the host asks background work to wait", () =>
  Effect.gen(function* () {
    expect(yield* readsOver15Minutes({ hostFree: false, windowWantsProviderStatus: false })).toBe(
      0,
    );
  }),
);
