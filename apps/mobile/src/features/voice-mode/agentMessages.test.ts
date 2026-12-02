import type { EnvironmentThread } from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import { createAgentMessageTracker } from "./agentMessages";

type Row = {
  readonly id: string;
  readonly type?: string;
  readonly text?: string;
  readonly streaming?: boolean;
  readonly visibility?: "local" | "inherited" | "synthetic";
  readonly parentItemId?: string | null;
};

function thread(rows: ReadonlyArray<Row>): EnvironmentThread {
  return {
    projection: {
      visibleTurnItems: rows.map((row) => ({
        visibility: row.visibility ?? "local",
        item: {
          type: row.type ?? "assistant_message",
          messageId: row.id,
          text: row.text ?? `Text of ${row.id}.`,
          streaming: row.streaming ?? false,
          parentItemId: row.parentItemId ?? null,
        },
      })),
    },
  } as unknown as EnvironmentThread;
}

describe("createAgentMessageTracker", () => {
  it("reports nothing that was there at the start, but hands back the newest message", () => {
    const tracker = createAgentMessageTracker();
    expect(tracker.next(null)).toEqual({ fresh: [], latest: null });
    expect(tracker.next(thread([{ id: "a" }, { id: "b" }]))).toEqual({
      fresh: [],
      latest: { id: "b", markdown: "Text of b." },
    });
  });

  it("reports a message once it has finished arriving, and only once", () => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }]));
    expect(tracker.next(thread([{ id: "a" }, { id: "b", streaming: true }])).fresh).toEqual([]);

    const done = thread([{ id: "a" }, { id: "b" }]);
    expect(tracker.next(done).fresh).toEqual([{ id: "b", markdown: "Text of b." }]);
    expect(tracker.next(done).fresh).toEqual([]);
  });

  it("reports several new messages oldest first, with the work between them left out", () => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }]));
    const fresh = tracker.next(
      thread([
        { id: "a" },
        { id: "user", type: "user_message" },
        { id: "b" },
        { id: "tool", type: "tool_call" },
        { id: "sub", parentItemId: "tool" },
        { id: "old", visibility: "inherited" },
        { id: "blank", text: "  " },
        { id: "c" },
      ]),
    ).fresh;
    expect(fresh.map((message) => message.id)).toEqual(["b", "c"]);
  });

  it("reads a message that was still arriving when following started", () => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }, { id: "b", streaming: true }]));
    expect(tracker.next(thread([{ id: "a" }, { id: "b" }])).fresh.map((m) => m.id)).toEqual(["b"]);
  });
});
