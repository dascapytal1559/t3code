import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  agentCacheCold,
  agentCacheColdPatch,
  claudeContextFullTokens,
  NEW_SESSION_AGENT_COMPACT_WINDOW_TOKENS,
  newSessionThresholdTokens,
  resolveAgentContextPolicy,
  threadIdleCompaction,
} from "./agentContextPolicy.ts";

const instanceId = ProviderInstanceId.make("claudeAgent");
const off = { ...DEFAULT_SERVER_SETTINGS, idleCompaction: "off" as const };
const lineage = {
  rootThreadId: ThreadId.make("t"),
  parentThreadId: null,
  relationshipToParent: null,
};
const firstmate = { coordinator: true, providerInstanceId: instanceId, lineage };
const albert = { pinnedAt: "2026-12-01T16:50:57.455Z", providerInstanceId: instanceId, lineage };

describe("threshold maths", () => {
  it("takes Claude's reported auto-compact point, else its window less the reserve", () => {
    expect(claudeContextFullTokens({ autoCompactThreshold: 267_000, maxTokens: 400_000 })).toBe(
      267_000,
    );
    expect(claudeContextFullTokens({ maxTokens: 400_000 })).toBe(367_000);
    expect(claudeContextFullTokens({ maxTokens: null })).toBeNull();
    expect(claudeContextFullTokens({ maxTokens: 20_000 })).toBeNull();
  });

  it("starts a new session one typical turn below that point", () => {
    expect(newSessionThresholdTokens(367_000)).toBe(337_000);
    expect(newSessionThresholdTokens(10_000)).toBe(0);
  });

  it("keeps the new-session point where it was once T3 moves Claude's point out", () => {
    expect(NEW_SESSION_AGENT_COMPACT_WINDOW_TOKENS - 33_000).toBe(434_000);
    expect(newSessionThresholdTokens(434_000)).toBe(337_000);
  });
});

describe("threadIdleCompaction", () => {
  it("compacts FirstMate's main thread before its cache expires unless its project picks a mode", () => {
    expect(threadIdleCompaction(off, firstmate, undefined)).toBe("beforeCacheExpires");
    expect(threadIdleCompaction(off, firstmate, "default")).toBe("beforeCacheExpires");
    expect(threadIdleCompaction(off, firstmate, "off")).toBe("off");
    expect(threadIdleCompaction(off, firstmate, "onReturn")).toBe("onReturn");
  });

  it("leaves a secondmate and any other thread to the settings", () => {
    const secondmate = { ...firstmate, crewOf: ThreadId.make("firstmate") };
    expect(threadIdleCompaction(off, secondmate, undefined)).toBe("off");
    expect(threadIdleCompaction(off, { providerInstanceId: instanceId }, undefined)).toBe("off");
  });
});

describe("agentCacheCold", () => {
  it("reads what is in effect, compaction first", () => {
    expect(agentCacheCold(off, firstmate, undefined)).toEqual({ choice: "compact" });
    expect(agentCacheCold(off, firstmate, { clearAfterQuiet: "cache" })).toEqual({
      choice: "compact",
    });
    expect(agentCacheCold(off, albert, { clearAfterQuiet: "cache" })).toEqual({
      choice: "newSession",
      after: "cache",
    });
    expect(agentCacheCold(off, albert, { clearAfterQuiet: 30 })).toEqual({
      choice: "newSession",
      after: 30,
    });
    expect(agentCacheCold(off, albert, undefined)).toEqual({ choice: "nothing" });
  });

  it("starts a new session on an agent not on Claude, which never compacts", () => {
    const codexFirstmate = { ...firstmate, providerInstanceId: ProviderInstanceId.make("codex") };
    expect(agentCacheCold(off, codexFirstmate, { clearAfterQuiet: "cache" })).toEqual({
      choice: "newSession",
      after: "cache",
    });
    expect(agentCacheCold(off, codexFirstmate, undefined)).toEqual({ choice: "nothing" });
  });
});

describe("agentCacheColdPatch", () => {
  it("writes only the project settings that change, and turns the return offer off", () => {
    expect(agentCacheColdPatch("compact", off, firstmate, {})).toEqual({});
    expect(agentCacheColdPatch("newSession", off, firstmate, {})).toEqual({
      idleCompaction: "off",
      clearAfterQuiet: "cache",
    });
    expect(agentCacheColdPatch("nothing", off, firstmate, { clearAfterQuiet: "cache" })).toEqual({
      idleCompaction: "off",
      clearAfterQuiet: null,
    });
    expect(agentCacheColdPatch("compact", off, albert, { clearAfterQuiet: "cache" })).toEqual({
      idleCompaction: "beforeCacheExpires",
      clearAfterQuiet: null,
    });
    // A quiet time the project already set stays.
    expect(agentCacheColdPatch("newSession", off, albert, { clearAfterQuiet: 30 })).toEqual({});
    const onReturn = { ...DEFAULT_SERVER_SETTINGS, idleCompaction: "onReturn" as const };
    expect(agentCacheColdPatch("nothing", onReturn, albert, {})).toEqual({ idleCompaction: "off" });
  });

  it("makes each choice what the box then reads", () => {
    for (const thread of [firstmate, albert]) {
      for (const start of [
        {},
        { clearAfterQuiet: "cache" as const },
        { idleCompaction: "off" as const },
      ]) {
        for (const choice of ["compact", "newSession", "nothing"] as const) {
          const next = { ...start, ...agentCacheColdPatch(choice, off, thread, start) };
          expect(agentCacheCold(off, thread, next).choice).toBe(choice);
        }
      }
    }
  });
});

describe("resolveAgentContextPolicy", () => {
  it("shows only on a pinned agent on Claude", () => {
    const usage = { maxTokens: 400_000 };
    const base = { project: undefined, settings: off, usage };
    expect(resolveAgentContextPolicy({ ...base, thread: albert })).not.toBeNull();
    expect(
      resolveAgentContextPolicy({ ...base, thread: { providerInstanceId: instanceId, lineage } }),
    ).toBeNull();
    expect(
      resolveAgentContextPolicy({
        ...base,
        thread: { ...albert, crewOf: ThreadId.make("firstmate") },
      }),
    ).toBeNull();
    expect(
      resolveAgentContextPolicy({
        ...base,
        thread: { ...albert, providerInstanceId: ProviderInstanceId.make("codex") },
      }),
    ).toBeNull();
  });

  it("names the points each choice fires at", () => {
    const policy = resolveAgentContextPolicy({
      thread: firstmate,
      project: { clearBeforeAutoCompact: true },
      settings: off,
      usage: { maxTokens: 400_000, autoCompactThreshold: 367_000 },
    });
    expect(policy).toEqual({
      contextFull: {
        choice: "newSession",
        compactAtTokens: 367_000,
        autoCompactOff: false,
        newSessionAtTokens: 337_000,
      },
      cacheCold: {
        choice: "compact",
        after: null,
        compactLeadMinutes: 2,
        compactMinTokens: 200_000,
        newSessionMinTokens: 130_000,
      },
    });
    // T3's window for a new-session agent: Claude compacts later, the new session stays put.
    const moved = resolveAgentContextPolicy({
      thread: firstmate,
      project: { clearBeforeAutoCompact: true },
      settings: off,
      usage: { maxTokens: 1_000_000, autoCompactThreshold: 434_000 },
    });
    expect(moved?.contextFull).toEqual({
      choice: "newSession",
      compactAtTokens: 434_000,
      autoCompactOff: false,
      newSessionAtTokens: 337_000,
    });
    const autoCompactOff = resolveAgentContextPolicy({
      thread: firstmate,
      project: undefined,
      settings: off,
      usage: { maxTokens: 400_000, autoCompactOff: true },
    });
    expect(autoCompactOff?.contextFull).toEqual({
      choice: "compact",
      compactAtTokens: null,
      autoCompactOff: true,
      newSessionAtTokens: 337_000,
    });
  });
});
