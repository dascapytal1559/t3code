import {
  EnvironmentId,
  ProviderInstanceId,
  ProviderSetupError,
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
  type UsageModelFilter,
  type UsageProviderKind,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import {
  environmentIdsKey,
  LIMITS_LIVE_REFRESH_INTERVAL_MS,
  mergeSelectedUsage,
  refreshUsage,
  refreshUsageLimits,
  resetCreditFailureText,
  type AnsweredEnvironmentUsage,
} from "./usage.ts";

const input = {
  sinceDay: UsageDay.make("2026-09-05"),
  untilDay: UsageDay.make("2026-09-05"),
  timeZone: "UTC",
};
const pricing = { status: "fresh" as const, source: "test", fetchedAt: null, knownModels: 1 };
const summary: UsageSummary = {
  ...input,
  contractVersion: USAGE_CONTRACT_VERSION,
  readAt: "2026-09-05T12:00:00Z",
  buckets: [],
  sources: [],
  pricing,
  scanDurationMs: 1,
};
const registries: AtomRegistry.AtomRegistry[] = [];
afterEach(() => {
  for (const registry of registries.splice(0)) registry.dispose();
});

function harness(ids = ["a"], modelFilters: Record<string, UsageModelFilter> = {}) {
  const registry = AtomRegistry.make();
  registries.push(registry);
  const environments = ids.map((id) => {
    const environmentId = EnvironmentId.make(id);
    const rates = Promise.withResolvers<
      AsyncResult.Success<typeof pricing> | AsyncResult.Failure<never, Error>
    >();
    const scan = Promise.withResolvers<UsageSummary>();
    const scanStarted = Promise.withResolvers<void>();
    const presentation = Atom.make({
      connection: { phase: "connected" },
    } as EnvironmentPresentation | null);
    const query = Atom.make(
      Effect.promise(() => {
        scanStarted.resolve();
        return scan.promise;
      }),
    );
    return { environmentId, rates, scan, scanStarted, presentation, query };
  });
  function get(environmentId: EnvironmentId) {
    const environment = environments.find((entry) => entry.environmentId === environmentId);
    if (!environment) throw new Error(`Unknown environment: ${environmentId}`);
    return environment;
  }
  const requested: { environmentId: EnvironmentId; input: UsageSummaryInput }[] = [];
  const options = {
    registry,
    environmentIds: environments.map((entry) => entry.environmentId),
    input,
    server: {
      usageSummary: (target: { environmentId: EnvironmentId; input: UsageSummaryInput }) => {
        requested.push(target);
        return get(target.environmentId).query;
      },
      usageModelFilterAtom: (environmentId: EnvironmentId) =>
        Atom.make<UsageModelFilter | undefined>(modelFilters[environmentId]),
      refreshUsageRates: {
        label: "test:rates",
        requiredScopes: () => [],
        permissionAtom: () => Atom.make(true),
        run: (
          _registry: AtomRegistry.AtomRegistry,
          { environmentId }: { environmentId: EnvironmentId },
        ) =>
          Effect.promise(() => get(environmentId).rates.promise).pipe(
            Effect.flatMap((result) =>
              AsyncResult.isSuccess(result)
                ? Effect.succeed(result.value)
                : Effect.failCause(result.cause),
            ),
          ),
      },
    },
    presentations: {
      presentationAtom: (environmentId: EnvironmentId) => get(environmentId).presentation,
    },
  } satisfies Parameters<typeof refreshUsage>[0];
  return { registry, environments, requested, refresh: () => refreshUsage(options) };
}

describe("manual usage refresh", () => {
  it.each(["success", "failure"])("waits for the rescan after a pricing %s", async (result) => {
    const {
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    let finished = false;
    const refreshing = refresh().then(() => {
      finished = true;
    });
    expect(finished).toBe(false);
    entry.rates.resolve(
      result === "success"
        ? AsyncResult.success(pricing)
        : AsyncResult.fail(new Error("Pricing offline")),
    );
    await entry.scanStarted.promise;
    expect(finished).toBe(false);
    entry.scan.resolve(summary);
    await refreshing;
    expect(finished).toBe(true);
  });

  it("rescans each environment with its own configured model filter", async () => {
    const modelFilter = { include: [{ provider: "claude" as const, model: "orbit-1" }] };
    const { environments, requested, refresh } = harness(["filtered", "plain"], {
      filtered: modelFilter,
    });
    const refreshing = refresh();
    for (const entry of environments) {
      entry.rates.resolve(AsyncResult.success(pricing));
      entry.scan.resolve(summary);
    }
    await refreshing;
    expect(requested).toEqual([
      { environmentId: "filtered", input: { ...input, modelFilter } },
      { environmentId: "plain", input },
    ]);
  });

  it("settles when an environment disconnects during the rescan", async () => {
    const {
      registry,
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    const refreshing = refresh();
    entry.rates.resolve(AsyncResult.success(pricing));
    await entry.scanStarted.promise;
    registry.set(entry.presentation, null);
    await refreshing;
  });

  it("waits for healthy environments without waiting for a recovering environment", async () => {
    const { registry, environments, refresh } = harness(["healthy", "recovering"]);
    const [healthy, recovering] = environments;
    registry.set(recovering!.presentation, null);
    let finished = false;
    const refreshing = refresh().then(() => {
      finished = true;
    });
    for (const entry of environments) entry.rates.resolve(AsyncResult.success(pricing));
    await healthy!.scanStarted.promise;
    expect(finished).toBe(false);
    healthy!.scan.resolve(summary);
    await refreshing;
    expect(finished).toBe(true);
  });

  it("replaces a scan that started before pricing was refreshed", async () => {
    const {
      registry,
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    let reads = 0;
    const rescanned = Promise.withResolvers<void>();
    const query = Atom.make(
      Effect.promise(() => {
        reads += 1;
        if (reads > 1) {
          rescanned.resolve();
          return Promise.resolve(summary);
        }
        return new Promise<UsageSummary>(() => {});
      }),
    );
    entry.query = query;
    const unmount = registry.mount(query);
    expect(reads).toBe(1);
    const refreshing = refresh();
    entry.rates.resolve(AsyncResult.success(pricing));
    await rescanned.promise;
    await refreshing;
    expect(reads).toBe(2);
    unmount();
  });
});

it("keeps an environment id containing a comma apart from two environments", () => {
  expect(environmentIdsKey([EnvironmentId.make("a,b")])).not.toBe(
    environmentIdsKey([EnvironmentId.make("b"), EnvironmentId.make("a")]),
  );
});

describe("limits refresh cooldown", () => {
  it("shares an in-flight check and skips duplicate automatic refreshes", async () => {
    const id = EnvironmentId.make("limits-in-flight");
    const oldCheck = Promise.withResolvers<string>();
    const first = refreshUsageLimits(id, () => oldCheck.promise, true);
    const newCheck = vi.fn(async () => "new limits");
    const manual = refreshUsageLimits(id, newCheck);
    expect(await refreshUsageLimits(id, newCheck, true)).toBeUndefined();
    expect(newCheck).not.toHaveBeenCalled();
    oldCheck.resolve("old limits");
    expect(await first).toBe("old limits");
    expect(await manual).toBe("old limits");
    expect(newCheck).not.toHaveBeenCalled();
  });

  it("lets each live-refresh interval read again, even after a slow read", async () => {
    vi.useFakeTimers({ now: 0, toFake: ["Date"] });
    try {
      const id = EnvironmentId.make("limits-live-interval");
      const check = vi.fn(async () => {
        // The read takes a minute, so it finishes well after it started.
        vi.advanceTimersByTime(60_000);
        return "limits";
      });
      expect(await refreshUsageLimits(id, check, true)).toBe("limits");
      vi.setSystemTime(2 * 60_000);
      expect(await refreshUsageLimits(id, check, true)).toBeUndefined();
      vi.setSystemTime(LIMITS_LIVE_REFRESH_INTERVAL_MS);
      expect(await refreshUsageLimits(id, check, true)).toBe("limits");
      expect(check).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("reset credit failure text", () => {
  it("shows the server's reason, falling back only when there is none", () => {
    const refused = new ProviderSetupError({
      instanceId: ProviderInstanceId.make("claude"),
      operation: "consume-reset-credit",
      detail: "This provider is disabled.",
    });
    expect(resetCreditFailureText(AsyncResult.failure(Cause.fail(refused)))).toBe(
      "This provider is disabled.",
    );
    expect(resetCreditFailureText(AsyncResult.failure(Cause.die("Socket closed")))).toBe(
      "Socket closed",
    );
    for (const cause of [Cause.fail({}), Cause.interrupt()]) {
      expect(resetCreditFailureText(AsyncResult.failure(cause))).toBe(
        "Could not use the reset credit.",
      );
    }
  });
});

const NONE: ReadonlySet<UsageProviderKind> = new Set();

function usageBucket(
  provider: UsageProviderKind,
  costUsd: number,
  outputTokens: number,
): UsageBucket {
  return {
    day: "2026-11-01",
    hourStart: "2026-11-01T10:00:00.000Z",
    provider,
    model: `${provider}-model`,
    totals: {
      uncachedInputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens,
      reasoningTokens: 0,
    },
    records: 1,
    sessions: 1,
    costUsd,
    costSource: "modelPriced",
    unpricedRecords: 0,
    cacheSavingsUsd: costUsd / 2,
    categoryCostUsd: { input: 0, cacheRead: 0, cacheWrite: 0, output: costUsd },
  } as UsageBucket;
}

function usageSource(provider: UsageProviderKind, distinctSessions: number) {
  return {
    fingerprint: {
      hostId: "host-a",
      provider,
      resolvedHomePath: `/data/${provider}`,
      volumeId: "volume-a",
    },
    status: "ok",
    distinctSessions,
  };
}

const answeredEnvironment = {
  environmentId: EnvironmentId.make("environment-a"),
  label: "Environment A",
  summary: {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: "2026-11-01T12:00:00.000Z",
    buckets: [
      usageBucket("claude", 30, 300),
      usageBucket("codex", 10, 100),
      usageBucket("grok", 10, 100),
    ],
    sources: [usageSource("claude", 3), usageSource("codex", 2), usageSource("grok", 1)],
  } as unknown as UsageSummary,
} satisfies AnsweredEnvironmentUsage;

describe("mergeSelectedUsage", () => {
  it("lists nothing as excluded while every provider counts", () => {
    const usage = mergeSelectedUsage([answeredEnvironment], NONE);

    expect(usage.costUsd).toBe(50);
    expect(usage.excludedProviders).toEqual([]);
  });

  it("drops a hidden provider from every figure but keeps its own totals aside", () => {
    const usage = mergeSelectedUsage([answeredEnvironment], new Set<UsageProviderKind>(["claude"]));

    expect(usage.costUsd).toBe(20);
    expect(usage.totalTokens).toBe(200);
    expect(usage.sessions).toBe(3);
    expect(usage.costQuality.cacheSavingsUsd).toBe(10);
    expect(usage.categoryCost.output).toBe(20);
    expect(usage.models.map(({ model }) => model).toSorted()).toEqual([
      "codex-model",
      "grok-model",
    ]);
    expect(
      usage.providers
        .map(({ provider, costShare, tokenShare }) => [provider, costShare, tokenShare])
        .toSorted(),
    ).toEqual([
      ["codex", 0.5, 0.5],
      ["grok", 0.5, 0.5],
    ]);
    for (const period of [...usage.daily, ...usage.hourly]) {
      expect(period.costUsd).toBe(20);
      expect(period.byProvider.has("claude")).toBe(false);
    }

    expect(usage.excludedProviders).toEqual([
      expect.objectContaining({ provider: "claude", costUsd: 30, totalTokens: 300, sessions: 3 }),
    ]);
  });

  it("leaves nothing to chart when every provider is hidden", () => {
    const usage = mergeSelectedUsage(
      [answeredEnvironment],
      new Set<UsageProviderKind>(["claude", "codex", "grok"]),
    );

    expect(usage.costUsd).toBe(0);
    expect(usage.providers).toEqual([]);
    expect(usage.daily).toEqual([]);
    expect(usage.excludedProviders.map(({ provider }) => provider).toSorted()).toEqual([
      "claude",
      "codex",
      "grok",
    ]);
  });
});
