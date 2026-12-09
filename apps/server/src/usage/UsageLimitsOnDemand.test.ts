import { ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as UsageLimitsOnDemand from "./UsageLimitsOnDemand.ts";

const NOW = Date.parse("2026-12-09T06:00:00.000Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const claude = ProviderInstanceId.make("claudeAgent");

const provider = (checkedAtMs: number) =>
  ({
    instanceId: claude,
    driver: "claudeAgent",
    enabled: true,
    usageLimits: { checkedAt: iso(checkedAtMs), windows: [] },
  }) as unknown as ServerProvider;

/**
 * A registry holding one Claude reading taken `ageMs` before NOW. A read waits for `gate` when
 * given, then saves a new reading unless `fails`; `probeFails` publishes a failed probe instead,
 * the way the providers do.
 */
const harness = (input: {
  readonly ageMs: number;
  readonly fails?: boolean;
  readonly probeFails?: string;
  readonly gate?: Deferred.Deferred<void>;
}) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const providers = yield* Ref.make<ReadonlyArray<ServerProvider>>([provider(NOW - input.ageMs)]);
    const changes = yield* PubSub.unbounded<ReadonlyArray<ServerProvider>>();
    const reads = yield* Ref.make(0);
    const registry = Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Ref.get(providers),
      streamChanges: Stream.fromPubSub(changes),
      refreshUsageLimits: () =>
        Effect.gen(function* () {
          yield* Ref.update(reads, (count) => count + 1);
          if (input.gate) yield* Deferred.await(input.gate);
          if (input.fails) return;
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          const next =
            input.probeFails === undefined
              ? [provider(now)]
              : [
                  {
                    ...provider(now),
                    usageLimits: {
                      checkedAt: iso(now),
                      windows: [],
                      unavailable: { reason: "probeFailed", message: input.probeFails },
                    },
                  } as unknown as ServerProvider,
                ];
          yield* Ref.set(providers, next);
          yield* PubSub.publish(changes, next);
        }),
    });
    const service = yield* UsageLimitsOnDemand.make.pipe(Effect.provide(registry));
    return { service, reads: Ref.get(reads) };
  });

const TEN_MINUTES = 600;

it.effect("reads an old reading once", () =>
  Effect.gen(function* () {
    const { service, reads } = yield* harness({ ageMs: 11 * 60_000 });
    const [result] = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES });
    expect(yield* reads).toBe(1);
    expect(result).toEqual({
      instanceId: claude,
      state: "read",
      checkedAt: iso(NOW),
      attemptedAt: iso(NOW),
    });
  }),
);

it.effect("shares one read between two calls at once", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    const { service, reads } = yield* harness({ ageMs: 11 * 60_000, gate });
    const first = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES }).pipe(Effect.forkChild);
    const second = yield* service
      .refresh({ maxAgeSeconds: TEN_MINUTES, instanceIds: [claude] })
      .pipe(Effect.forkChild);
    yield* TestClock.adjust("1 millis");
    yield* Deferred.succeed(gate, undefined);
    const results = [...(yield* Fiber.join(first)), ...(yield* Fiber.join(second))];
    expect(yield* reads).toBe(1);
    expect(results.map((result) => result.state)).toEqual(["read", "read"]);
  }),
);

it.effect("does not re-read a fresh reading", () =>
  Effect.gen(function* () {
    const { service, reads } = yield* harness({ ageMs: 4 * 60_000 });
    const [result] = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES });
    expect(yield* reads).toBe(0);
    expect(result).toEqual({
      instanceId: claude,
      state: "fresh",
      checkedAt: iso(NOW - 4 * 60_000),
      attemptedAt: null,
    });
  }),
);

it.effect("reads at most every 30 seconds, even asked with no age allowed", () =>
  Effect.gen(function* () {
    const { service, reads } = yield* harness({ ageMs: 11 * 60_000 });
    expect((yield* service.refresh({ maxAgeSeconds: 0 }))[0]?.state).toBe("read");
    yield* TestClock.adjust("29 seconds");
    expect((yield* service.refresh({ maxAgeSeconds: 0 }))[0]?.state).toBe("fresh");
    expect(yield* reads).toBe(1);
    yield* TestClock.adjust("2 seconds");
    expect((yield* service.refresh({ maxAgeSeconds: 0 }))[0]?.state).toBe("read");
    expect(yield* reads).toBe(2);
  }),
);

it.effect("reports a failed read's error, keeps the old time, and waits a minute to retry", () =>
  Effect.gen(function* () {
    const { service, reads } = yield* harness({ ageMs: 11 * 60_000, fails: true });
    const old = iso(NOW - 11 * 60_000);
    const pending = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES }).pipe(Effect.forkChild);
    yield* TestClock.adjust(UsageLimitsOnDemand.READ_LANDS_WITHIN);
    const [failed] = yield* Fiber.join(pending);
    expect(failed).toMatchObject({ state: "failed", checkedAt: old, attemptedAt: iso(NOW) });
    expect(failed?.error).toBeTypeOf("string");

    const [waiting] = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES });
    expect(yield* reads).toBe(1);
    expect(waiting).toMatchObject({
      state: "waiting",
      checkedAt: old,
      error: failed?.error,
      retryAt: iso(NOW + UsageLimitsOnDemand.RETRY_AFTER_FAILURE_MS),
    });

    yield* TestClock.adjust("45 seconds");
    const retry = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES }).pipe(Effect.forkChild);
    yield* TestClock.adjust(UsageLimitsOnDemand.READ_LANDS_WITHIN);
    yield* Fiber.join(retry);
    expect(yield* reads).toBe(2);
  }),
);

it.effect("counts a failed probe as a failed read and waits a minute to retry", () =>
  Effect.gen(function* () {
    const { service, reads } = yield* harness({
      ageMs: 11 * 60_000,
      probeFails: "Claude did not answer the usage request.",
    });
    const [failed] = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES });
    expect(failed).toMatchObject({
      state: "failed",
      error: "Claude did not answer the usage request.",
    });
    const [waiting] = yield* service.refresh({ maxAgeSeconds: TEN_MINUTES });
    expect(yield* reads).toBe(1);
    expect(waiting?.state).toBe("waiting");
  }),
);
