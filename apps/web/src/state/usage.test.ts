import {
  EnvironmentId,
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
  type UsageProviderKind,
  type UsageSummary,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mergeSelectedUsage } from "@t3tools/client-runtime/state/usage";
import { shownTokens, type EnvironmentUsageStatus } from "./usage";

const NONE: ReadonlySet<UsageProviderKind> = new Set();

function bucket(provider: UsageProviderKind, costUsd: number, outputTokens: number): UsageBucket {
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

function source(provider: UsageProviderKind, distinctSessions: number) {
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

const environment = {
  environmentId: EnvironmentId.make("environment-a"),
  label: "Environment A",
  isPending: false,
  canReadDiagnostics: true,
  pinned: false,
  isConnected: true,
  error: null,
  accessRequests: [],
  summary: {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: "2026-11-01T12:00:00.000Z",
    buckets: [bucket("claude", 30, 300), bucket("codex", 10, 100), bucket("grok", 10, 100)],
    sources: [source("claude", 3), source("codex", 2), source("grok", 1)],
  } as unknown as UsageSummary,
} satisfies EnvironmentUsageStatus;

describe("shownTokens", () => {
  const shown = (environments: readonly EnvironmentUsageStatus[]) => ({
    shown: { window: {} as never, merged: mergeSelectedUsage(environments, NONE), environments },
    environments,
  });

  it("is the merged total once an environment answers", () => {
    expect(shownTokens(shown([environment]))).toBe(500);
  });

  it("is null while nothing has answered, so no reading looks like zero", () => {
    expect(shownTokens({ shown: null, environments: [environment] })).toBeNull();
    expect(shownTokens(shown([{ ...environment, summary: null }]))).toBeNull();
  });

  it("is null while an agent still waits for leave to be read, as the page asks instead", () => {
    const asking = {
      ...environment,
      accessRequests: [
        { instanceId: "claude", driver: "claudeAgent", provider: "claude", paths: [] },
      ],
    } as unknown as EnvironmentUsageStatus;
    expect(shownTokens(shown([asking]))).toBeNull();
  });
});
