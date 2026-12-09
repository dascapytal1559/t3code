// Fork: reads a provider instance's usage limits now, for a caller deciding on them (FirstMate's
// account sizing). It ignores the background pause on a locked screen on purpose: the caller is
// deciding now, and the regular reads stop while the screen is locked.
import {
  IsoDateTime,
  ProviderInstanceId,
  TrimmedNonEmptyString,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";

export const RETRY_AFTER_FAILURE_MS = 60_000;
export const MIN_READ_INTERVAL_MS = 30_000;
// Antigravity publishes its reading after its read call returns, so the read ends when the
// reading lands. Inside FirstMate's 20-second bound on a sizing read.
export const READ_LANDS_WITHIN = "15 seconds";

export const UsageLimitsReading = Schema.Struct({
  instanceId: ProviderInstanceId,
  /**
   * `fresh`: young enough, not read. `read`: read now. `failed`: read now, no new reading.
   * `waiting`: a read failed under a minute ago, so not read again yet. `unavailable`: T3 cannot
   * read this instance's limits.
   */
  state: Schema.Literals(["fresh", "read", "failed", "waiting", "unavailable"]),
  /** When the saved reading was taken; a failed read leaves it as it was. */
  checkedAt: Schema.NullOr(IsoDateTime),
  /** When this tool last asked for a read of this instance. */
  attemptedAt: Schema.NullOr(IsoDateTime),
  error: Schema.optionalKey(TrimmedNonEmptyString),
  /** For `waiting`: when a read may be asked for again. */
  retryAt: Schema.optionalKey(IsoDateTime),
});
export type UsageLimitsReading = typeof UsageLimitsReading.Type;

interface Attempt {
  readonly atMs: number;
  readonly error?: string;
}

export class UsageLimitsOnDemand extends Context.Service<
  UsageLimitsOnDemand,
  {
    /**
     * Reads each instance whose saved reading is older than `maxAgeSeconds`, and never one younger
     * than `MIN_READ_INTERVAL_MS`; default every one.
     */
    readonly refresh: (input: {
      readonly maxAgeSeconds: number;
      readonly instanceIds?: ReadonlyArray<ProviderInstanceId> | undefined;
    }) => Effect.Effect<ReadonlyArray<UsageLimitsReading>>;
  }
>()("t3/usage/UsageLimitsOnDemand") {}

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const findProvider = (providers: ReadonlyArray<ServerProvider>, instanceId: ProviderInstanceId) =>
  providers.find((provider) => provider.instanceId === instanceId);

const whyUnreadable = (provider: ServerProvider | undefined): string | undefined => {
  if (provider === undefined || !provider.enabled)
    return "No enabled provider instance has this id.";
  const limits = provider.usageLimits;
  if (limits === undefined || limits.unavailable?.reason === "unsupported") {
    return "This instance reports no usage limits.";
  }
  if (limits.needsUsageAccess) return "T3 needs the user's usage access to read this instance.";
  return undefined;
};

export const make = Effect.gen(function* () {
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const attempts = yield* Ref.make<ReadonlyMap<ProviderInstanceId, Attempt>>(new Map());
  const inFlight = yield* Ref.make<ReadonlyMap<ProviderInstanceId, Deferred.Deferred<void>>>(
    new Map(),
  );

  const readNow = Effect.fn("UsageLimitsOnDemand.readNow")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const atMs = yield* Clock.currentTimeMillis;
    const before = findProvider(yield* registry.getProviders, instanceId)?.usageLimits?.checkedAt;
    const landed = (providers: ReadonlyArray<ServerProvider>) => {
      const checkedAt = findProvider(providers, instanceId)?.usageLimits?.checkedAt;
      return (
        checkedAt !== undefined &&
        (before === undefined || Date.parse(checkedAt) > Date.parse(before))
      );
    };
    // Detached, so a slow vendor read past the bound still saves its reading for the next caller.
    const reading = yield* registry
      .refreshUsageLimits(instanceId, { fresh: true })
      .pipe(Effect.forkDetach);
    yield* Effect.raceFirst(
      Fiber.join(reading).pipe(
        Effect.andThen(registry.getProviders),
        Effect.flatMap((providers) => (landed(providers) ? Effect.void : Effect.never)),
      ),
      registry.streamChanges.pipe(Stream.filter(landed), Stream.runHead, Effect.asVoid),
    ).pipe(Effect.timeoutOption(READ_LANDS_WITHIN));
    const after = yield* registry.getProviders;
    const unavailable = findProvider(after, instanceId)?.usageLimits?.unavailable;
    const error =
      unavailable !== undefined
        ? (unavailable.message ??
          "The provider could not read its limits; the server log has the cause.")
        : landed(after)
          ? undefined
          : "T3 asked for a reading but none landed; the server log has the cause.";
    yield* Ref.update(attempts, (current) =>
      new Map(current).set(instanceId, error === undefined ? { atMs } : { atMs, error }),
    );
  });

  // Callers at the same moment share one read. Claim and fork together, so an interrupt between
  // them cannot leave a completion nobody settles.
  const readShared = (instanceId: ProviderInstanceId) =>
    Effect.uninterruptibleMask((restore) =>
      Ref.modify(
        inFlight,
        (
          current,
        ): readonly [
          { readonly owner: boolean; readonly done: Deferred.Deferred<void> },
          ReadonlyMap<ProviderInstanceId, Deferred.Deferred<void>>,
        ] => {
          const running = current.get(instanceId);
          if (running !== undefined) return [{ owner: false, done: running }, current];
          const done = Deferred.makeUnsafe<void>();
          return [{ owner: true, done }, new Map(current).set(instanceId, done)];
        },
      ).pipe(
        Effect.tap(({ owner, done }) =>
          owner
            ? restore(readNow(instanceId)).pipe(
                Effect.onExit((exit) =>
                  Ref.update(inFlight, (current) => {
                    const next = new Map(current);
                    next.delete(instanceId);
                    return next;
                  }).pipe(Effect.andThen(Deferred.done(done, exit))),
                ),
                Effect.forkDetach,
              )
            : Effect.void,
        ),
        Effect.flatMap(({ done }) => Deferred.await(done)),
      ),
    );

  const refreshOne = Effect.fn("UsageLimitsOnDemand.refreshOne")(function* (
    instanceId: ProviderInstanceId,
    maxAgeMs: number,
  ) {
    const provider = findProvider(yield* registry.getProviders, instanceId);
    const unreadable = whyUnreadable(provider);
    const previous = (yield* Ref.get(attempts)).get(instanceId);
    const checkedAt = provider?.usageLimits?.checkedAt ?? null;
    const attemptedAt = previous === undefined ? null : iso(previous.atMs);
    if (unreadable !== undefined) {
      return {
        instanceId,
        state: "unavailable",
        checkedAt,
        attemptedAt,
        error: unreadable,
      } as const;
    }
    const nowMs = yield* Clock.currentTimeMillis;
    if (
      checkedAt !== null &&
      provider?.usageLimits?.unavailable === undefined &&
      nowMs - Date.parse(checkedAt) <= maxAgeMs
    ) {
      return { instanceId, state: "fresh", checkedAt, attemptedAt } as const;
    }
    if (previous?.error !== undefined && nowMs - previous.atMs < RETRY_AFTER_FAILURE_MS) {
      return {
        instanceId,
        state: "waiting",
        checkedAt,
        attemptedAt,
        error: previous.error,
        retryAt: iso(previous.atMs + RETRY_AFTER_FAILURE_MS),
      } as const;
    }
    yield* readShared(instanceId);
    const attempt = (yield* Ref.get(attempts)).get(instanceId);
    const read = {
      instanceId,
      checkedAt:
        findProvider(yield* registry.getProviders, instanceId)?.usageLimits?.checkedAt ?? null,
      attemptedAt: attempt === undefined ? null : iso(attempt.atMs),
    };
    return attempt?.error === undefined
      ? ({ ...read, state: "read" } as const)
      : ({ ...read, state: "failed", error: attempt.error } as const);
  });

  const refresh: UsageLimitsOnDemand["Service"]["refresh"] = Effect.fn(
    "UsageLimitsOnDemand.refresh",
  )(function* ({ maxAgeSeconds, instanceIds }) {
    const targets =
      instanceIds ??
      (yield* registry.getProviders)
        .filter((provider) => whyUnreadable(provider) === undefined)
        .map((provider) => provider.instanceId);
    return yield* Effect.forEach(
      targets,
      (instanceId) => refreshOne(instanceId, Math.max(maxAgeSeconds * 1000, MIN_READ_INTERVAL_MS)),
      { concurrency: "unbounded" },
    );
  });

  return { refresh } satisfies UsageLimitsOnDemand["Service"];
});

export const layer = Layer.effect(UsageLimitsOnDemand, make);
