import { ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { formatContextWindowPercentage, resolveThreadContextActions } from "./threadContextWindow";

type Thread = NonNullable<Parameters<typeof resolveThreadContextActions>[0]["thread"]>;

const idle = {
  runtime: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus" },
  lineage: { parentThreadId: null, relationshipToParent: null },
  pinnedAt: null,
} as unknown as Thread;
const firstMate = { ...idle, coordinator: true } as Thread;
const albert = { ...idle, pinnedAt: "2026-12-01T16:50:57.455Z" } as Thread;
const compacting = [
  {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    slashCommands: [{ name: "compact" }],
  } as unknown as Pick<ServerProvider, "instanceId" | "slashCommands">,
];
const ready = { canOperateThread: true, connected: true, usedTokens: 84_000 };

describe("resolveThreadContextActions", () => {
  it("offers a new session only on a pinned agent's thread, and compaction only with /compact", () => {
    expect(
      resolveThreadContextActions({ ...ready, thread: firstMate, providers: compacting }),
    ).toEqual({ startNewSession: { blocked: null }, compact: { blocked: null } });
    expect(
      resolveThreadContextActions({ ...ready, thread: albert, providers: [] }).startNewSession,
    ).toEqual({ blocked: null });
    expect(resolveThreadContextActions({ ...ready, thread: idle, providers: compacting })).toEqual({
      startNewSession: null,
      compact: { blocked: null },
    });
    expect(resolveThreadContextActions({ ...ready, thread: idle, providers: [] })).toEqual({
      startNewSession: null,
      compact: null,
    });
    const secondmate = { ...firstMate, crewOf: "firstmate" } as unknown as Thread;
    expect(
      resolveThreadContextActions({ ...ready, thread: secondmate, providers: [] }).startNewSession,
    ).toBeNull();
  });

  it("says why an action waits, permission first", () => {
    const blocked = (input: Partial<typeof ready> & { readonly thread?: Thread }) => {
      const actions = resolveThreadContextActions({
        ...ready,
        thread: firstMate,
        providers: compacting,
        ...input,
      });
      return [actions.startNewSession?.blocked, actions.compact?.blocked];
    };
    const busy = { ...firstMate, hasPendingApprovals: true } as Thread;
    expect(blocked({ canOperateThread: false, thread: busy })).toEqual([
      "permission",
      "permission",
    ]);
    expect(blocked({ thread: busy, connected: false })).toEqual(["busy", "busy"]);
    expect(blocked({ connected: false })).toEqual(["offline", "offline"]);
    expect(blocked({ usedTokens: 0 })).toEqual([null, "empty"]);
  });
});

describe("formatContextWindowPercentage", () => {
  it("shows tenths below ten percent and whole percents above", () => {
    expect([4, 4.25, 42.4, null].map(formatContextWindowPercentage)).toEqual([
      "4%",
      "4.3%",
      "42%",
      null,
    ]);
  });
});
