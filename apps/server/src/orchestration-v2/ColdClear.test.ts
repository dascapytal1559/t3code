import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  type OrchestrationV2Notification,
  type OrchestrationV2ProviderTurnTokenUsage,
  type OrchestrationV2Run,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { NEW_SESSION_COLD_MIN_TOKENS } from "@t3tools/shared/agentContextPolicy";
import * as DateTime from "effect/DateTime";

import {
  coldClearRule,
  SESSION_ROTATION_NOTE,
  type ColdClearRecords,
  type ColdClearRule,
} from "./ColdClear.ts";
import { type FreshSessionInput, startsFreshSession } from "./SessionRotation.ts";

const NOW_MS = Date.parse("2026-11-15T06:00:00.000Z");
const MINUTE_MS = 60_000;
const iso = (offsetMs: number) => DateTime.formatIso(DateTime.makeUnsafe(NOW_MS + offsetMs));
const threadId = ThreadId.make("thread:firstmate");
const instanceId = ProviderInstanceId.make("claudeAgent");
const providerThreadId = ProviderThreadId.make("provider-thread:firstmate");

const RUN = {
  id: RunId.make("run:1"),
  threadId,
  ordinal: 1,
  providerInstanceId: instanceId,
  modelSelection: { instanceId, model: "claude-opus-5-5" },
  providerThreadId,
  userMessageId: MessageId.make("message:1"),
  rootNodeId: null,
  activeAttemptId: null,
  status: "completed",
  requestedAt: DateTime.makeUnsafe(NOW_MS - 120 * MINUTE_MS),
  startedAt: DateTime.makeUnsafe(NOW_MS - 120 * MINUTE_MS),
  completedAt: DateTime.makeUnsafe(NOW_MS - 61 * MINUTE_MS),
  checkpointId: null,
  contextHandoffId: null,
} satisfies OrchestrationV2Run;
const PROVIDER_THREAD = {
  id: providerThreadId,
  driver: ProviderDriverKind.make("claudeAgent"),
  providerInstanceId: instanceId,
  nativeThreadRef: {
    driver: ProviderDriverKind.make("claudeAgent"),
    nativeId: "session-1",
    strength: "strong" as const,
  },
};
const USAGE = {
  usedTokens: 250_000,
  promptCacheExpiresAt: iso(-MINUTE_MS),
  updatedAt: iso(-61 * MINUTE_MS),
} satisfies OrchestrationV2ProviderTurnTokenUsage;
type RuleThread = Parameters<typeof coldClearRule>[0] & { readonly coordinator?: boolean };
const LOGGER: RuleThread = {
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
};
const FIRSTMATE: RuleThread = { ...LOGGER, coordinator: true };
const COLD: ColdClearRecords = {
  thread: { id: threadId, modelSelection: { instanceId, model: "claude-sonnet-4-6" } },
  runs: [RUN],
  providerTurns: [{ providerThreadId, tokenUsage: USAGE }],
  runtimeRequests: [],
  contextTransfers: [],
};
const INPUT: FreshSessionInput = {
  text: "What's next?",
  attachments: [],
  createdBy: "user",
  creationSource: "web",
  modelSelection: COLD.thread.modelSelection,
};

const withUsage = (...usages: ReadonlyArray<OrchestrationV2ProviderTurnTokenUsage>) => ({
  ...COLD,
  providerTurns: usages.map((tokenUsage) => ({ providerThreadId, tokenUsage })),
});
const notification = (
  source: OrchestrationV2Notification["source"],
): OrchestrationV2Notification => ({ source, outcome: "updated", summary: "Woke" });
const CACHE_RULE: ColdClearRule = { kind: "cache" };
const QUIET_RULE: ColdClearRule = { kind: "quiet", minutes: 10 };
type Case = readonly [string, ColdClearRecords, Partial<FreshSessionInput>];
const freshWhenCold = (
  records: ColdClearRecords,
  providerThread: Parameters<typeof startsFreshSession>[1],
  input: FreshSessionInput,
  { nowMs, rule }: { readonly nowMs: number; readonly rule: ColdClearRule | undefined },
) =>
  startsFreshSession(records, providerThread, input, {
    nowMs,
    rule: { modelChange: false, contextFull: false, coldRule: rule },
  }) === "cold";
const decide = (records: ColdClearRecords, input: Partial<FreshSessionInput>) =>
  freshWhenCold(
    records,
    PROVIDER_THREAD,
    { ...INPUT, ...input },
    {
      nowMs: NOW_MS,
      rule: CACHE_RULE,
    },
  );

describe("coldClearRule", () => {
  const cache = { clearAfterQuiet: "cache" as const };
  const tenMinutes = { clearAfterQuiet: 10 };
  it.each<
    readonly [string, RuleThread, Parameters<typeof coldClearRule>[1], ColdClearRule | undefined]
  >([
    // A new FirstMate session is the user's call, so its main thread has no rule of its own.
    ["FirstMate's main thread", FIRSTMATE, undefined, undefined],
    ["FirstMate's main thread in a project that opts in", FIRSTMATE, tenMinutes, QUIET_RULE],
    ["a thread in a project that clears on cache expiry", LOGGER, cache, CACHE_RULE],
    ["a thread in a project that clears after quiet", LOGGER, tenMinutes, QUIET_RULE],
    ["a thread in a project that doesn't", LOGGER, { clearAfterQuiet: null }, undefined],
    ["a thread with no project record", LOGGER, undefined, undefined],
    ["a secondmate", { ...FIRSTMATE, crewOf: ThreadId.make("thread:fm") }, cache, undefined],
    ["a crew worker", { ...LOGGER, crewOf: ThreadId.make("thread:fm") }, tenMinutes, undefined],
    [
      "a subagent",
      { lineage: { ...LOGGER.lineage, relationshipToParent: "subagent" } },
      tenMinutes,
      undefined,
    ],
    [
      "a fork",
      {
        lineage: {
          parentThreadId: ThreadId.make("thread:parent"),
          relationshipToParent: "fork",
          rootThreadId: threadId,
        },
      },
      tenMinutes,
      undefined,
    ],
    [
      "a side chat",
      {
        lineage: {
          parentThreadId: ThreadId.make("thread:parent"),
          relationshipToParent: "fork",
          rootThreadId: threadId,
          sideChat: true,
        },
      },
      cache,
      undefined,
    ],
    [
      "a delegated task",
      {
        ...LOGGER,
        delegatedFrom: {
          environmentId: EnvironmentId.make("env:other"),
          threadId: ThreadId.make("thread:parent"),
          title: "Parent",
        },
      },
      tenMinutes,
      undefined,
    ],
  ])("for %s", (_name, thread, project, expected) => {
    expect(coldClearRule(thread, project)).toEqual(expected);
  });
});

describe("startsFreshSession under the cold rule", () => {
  const withRule = (
    rule: ColdClearRule | undefined,
    records: ColdClearRecords = COLD,
    providerThread: Parameters<typeof startsFreshSession>[1] = PROVIDER_THREAD,
  ) => freshWhenCold(records, providerThread, INPUT, { nowMs: NOW_MS, rule });
  const endedAgo = (minutes: number) => ({
    ...COLD,
    runs: [{ ...RUN, completedAt: DateTime.makeUnsafe(NOW_MS - minutes * MINUTE_MS) }],
  });

  it.each([
    ["the cache expired", CACHE_RULE, COLD.runs],
    ["the thread has been quiet", QUIET_RULE, endedAgo(10).runs],
  ] as const)("starts fresh once %s only from 130k used", (_name, rule, runs) => {
    const used = (usedTokens: number) => ({
      ...withUsage({ ...USAGE, usedTokens }),
      runs,
    });
    expect(NEW_SESSION_COLD_MIN_TOKENS).toBe(130_000);
    expect(withRule(rule, used(2_000))).toBe(false);
    expect(withRule(rule, used(NEW_SESSION_COLD_MIN_TOKENS - 1))).toBe(false);
    expect(withRule(rule, used(NEW_SESSION_COLD_MIN_TOKENS))).toBe(true);
    expect(withRule(rule, used(NEW_SESSION_COLD_MIN_TOKENS + 1))).toBe(true);
  });

  it("starts fresh once quiet where the provider reports no context size", () => {
    const providerThread = { ...PROVIDER_THREAD, driver: ProviderDriverKind.make("grok") };
    expect(withRule(QUIET_RULE, { ...endedAgo(10), providerTurns: [] }, providerThread)).toBe(true);
  });

  it("keeps the old session where the rule is off", () => {
    expect(withRule(undefined)).toBe(false);
  });

  it("starts fresh once the thread has been quiet for the set minutes, on any provider", () => {
    for (const driver of ["claudeAgent", "grok", "codex"]) {
      const providerThread = { ...PROVIDER_THREAD, driver: ProviderDriverKind.make(driver) };
      expect(withRule(QUIET_RULE, endedAgo(10), providerThread)).toBe(true);
      expect(withRule(QUIET_RULE, endedAgo(9), providerThread)).toBe(false);
    }
  });

  it("counts quiet from the latest run that started, warm cache or not", () => {
    const warm = withUsage({ ...USAGE, promptCacheExpiresAt: iso(30 * MINUTE_MS) });
    expect(withRule(QUIET_RULE, { ...warm, runs: endedAgo(11).runs })).toBe(true);
    expect(
      withRule(QUIET_RULE, {
        ...COLD,
        runs: [
          ...endedAgo(30).runs,
          { ...RUN, id: RunId.make("run:2"), completedAt: DateTime.makeUnsafe(NOW_MS - MINUTE_MS) },
        ],
      }),
    ).toBe(false);
    // The run about to start was queued just now and has not started yet.
    expect(
      withRule(QUIET_RULE, {
        ...COLD,
        runs: [
          ...endedAgo(30).runs,
          {
            ...RUN,
            id: RunId.make("run:2"),
            status: "queued",
            requestedAt: DateTime.makeUnsafe(NOW_MS),
            startedAt: null,
            completedAt: null,
          },
        ],
      }),
    ).toBe(true);
  });

  it("keeps the session of a provider that reports no cache expiry under the cache choice", () => {
    for (const driver of ["grok", "codex"]) {
      const providerThread = { ...PROVIDER_THREAD, driver: ProviderDriverKind.make(driver) };
      expect(withRule(CACHE_RULE, COLD, providerThread)).toBe(false);
    }
  });

  it.each<Case>([
    ["a new message after the cache expired", COLD, {}],
    ["the moment the cache expires", withUsage({ ...USAGE, promptCacheExpiresAt: iso(0) }), {}],
    ["T3's restart note", COLD, { notification: notification({ kind: "system" }) }],
    [
      "an hour after a request that reported no expiry",
      withUsage({ usedTokens: 250_000, updatedAt: iso(-60 * MINUTE_MS) }),
      {},
    ],
  ])("starts fresh for %s", (_name, records, input) => {
    expect(decide(records, input)).toBe(true);
  });

  it.each<readonly [string, Parameters<typeof startsFreshSession>[1]]>([
    ["a thread with no earlier session", undefined],
    ["a session the provider never opened", { ...PROVIDER_THREAD, nativeThreadRef: null }],
  ])("keeps the old session when it would resume %s", (_name, providerThread) => {
    for (const rule of [CACHE_RULE, QUIET_RULE]) {
      expect(freshWhenCold(COLD, providerThread, INPUT, { nowMs: NOW_MS, rule })).toBe(false);
    }
  });

  it.each<Case>([
    ["a warm cache", withUsage({ ...USAGE, promptCacheExpiresAt: iso(MINUTE_MS) }), {}],
    [
      "less than an hour after a request that reported no expiry",
      withUsage({ usedTokens: 250_000, updatedAt: iso(-59 * MINUTE_MS) }),
      {},
    ],
    [
      "an expired older request when the newest one is warm",
      withUsage(
        { ...USAGE, promptCacheExpiresAt: iso(30 * MINUTE_MS), updatedAt: iso(-30 * MINUTE_MS) },
        USAGE,
      ),
      {},
    ],
    ["a session with no usage", { ...COLD, providerTurns: [] }, {}],
  ])("keeps the old session for %s", (_name, records, input) => {
    expect(decide(records, input)).toBe(false);
  });

  it.each<Case>([
    [
      "a switch to another provider",
      COLD,
      { modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" } },
    ],
    ["a running turn", { ...COLD, runs: [{ ...RUN, status: "running" }] }, {}],
    ["a turn waiting on an answer", { ...COLD, runs: [{ ...RUN, status: "waiting" }] }, {}],
    ["a pending question or approval", { ...COLD, runtimeRequests: [{ status: "pending" }] }, {}],
    [
      "a pending fork",
      {
        ...COLD,
        contextTransfers: [{ type: "fork", targetThreadId: threadId, status: "pending" }],
      },
      {},
    ],
    [
      "a pending merge-back",
      {
        ...COLD,
        contextTransfers: [{ type: "merge_back", targetThreadId: threadId, status: "pending" }],
      },
      {},
    ],
    ["an armed /clear", COLD, { freshContext: true }],
    ["/compact", COLD, { text: "/compact" }],
    ["/logout", COLD, { text: "/logout" }],
    ["a goal control", COLD, { text: "/goal pause" }],
    ["a steer the running turn missed", COLD, { steerFollowUpOfRunId: RUN.id }],
    [
      "the continuation after a restart",
      COLD,
      { restartContinuationOfRunId: RUN.id, notification: notification({ kind: "system" }) },
    ],
    ["the resume after a usage limit", COLD, { usageLimitContinuationOfRunId: RUN.id }],
    ["a manual Continue", COLD, { manualContinuationOfRunId: RUN.id }],
    [
      "a delegated task reporting in",
      COLD,
      {
        notification: notification({ kind: "delegated_task", taskIds: [] }),
        delegatedCompletion: { parentRunId: RUN.id, generation: 1, taskIds: [] },
      },
    ],
    ["a pull request watch", COLD, { notification: notification({ kind: "monitor" }) }],
    ["a wake the old session buffered", COLD, { notification: notification({ kind: "subagent" }) }],
    ["a background command", COLD, { notification: notification({ kind: "command" }) }],
  ])("keeps the old session for %s, under either rule", (_name, records, input) => {
    expect(decide(records, input)).toBe(false);
    expect(
      freshWhenCold(
        records,
        PROVIDER_THREAD,
        { ...INPUT, ...input },
        { nowMs: NOW_MS, rule: QUIET_RULE },
      ),
    ).toBe(false);
  });
});

describe("SESSION_ROTATION_NOTE", () => {
  it("makes a new session, whoever started it, FirstMate's session start", () => {
    expect(SESSION_ROTATION_NOTE.summary).toBe("T3 started a new session");
    expect(SESSION_ROTATION_NOTE.text).toBe(
      "T3 started a new session for this thread. This turn is your session start: if your startup summary shows anything waiting under WAKE QUEUE, run `bin/fm-wake-drain.sh` now, handle what it shows, and run the acknowledgement it prints.",
    );
    expect(SESSION_ROTATION_NOTE.text).not.toContain("reply briefly");
  });

  const CODEX = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
  const changesModel = (records: ColdClearRecords, input: Partial<FreshSessionInput>) =>
    startsFreshSession(
      records,
      PROVIDER_THREAD,
      { ...INPUT, modelSelection: CODEX, ...input },
      { nowMs: NOW_MS, rule: { modelChange: true, contextFull: false, coldRule: undefined } },
    );

  it.each<Case>([
    [
      "a wake Claude has already answered",
      COLD,
      {
        createdBy: "agent",
        creationSource: "provider",
        notification: notification({ kind: "background_task" }),
      },
    ],
    ["a compaction", COLD, { text: "/compact" }],
    ["a turn a restart cut", COLD, { restartContinuationOfRunId: RUN.id }],
    ["a turn a usage limit stopped", COLD, { usageLimitContinuationOfRunId: RUN.id }],
    ["a steer its turn declined", COLD, { steerFollowUpOfRunId: RUN.id }],
    [
      "a fork still to apply",
      {
        ...COLD,
        contextTransfers: [{ type: "fork", targetThreadId: threadId, status: "pending" }],
      },
      {},
    ],
    [
      "a thread whose only run was rolled back",
      { ...COLD, runs: [{ ...RUN, status: "rolled_back" }] },
      {},
    ],
  ])("a model change leaves the old session to %s", (_name, records, input) => {
    expect(changesModel(records, input)).toBeNull();
  });

  it.each<Case>([
    ["Resume", COLD, { manualContinuationOfRunId: RUN.id }],
    ["a pending question", { ...COLD, runtimeRequests: [{ status: "pending" }] }, {}],
    ["a goal command", COLD, { text: "/goal ship it" }],
  ])("a model change starts fresh past %s", (_name, records, input) => {
    expect(changesModel(records, input)).toBe("model_changed");
  });
});
