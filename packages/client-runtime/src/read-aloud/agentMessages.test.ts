import type { EnvironmentThread } from "../state/shell.ts";
import { describe, expect, it } from "vite-plus/test";

import {
  agentMessageArriving,
  createAgentMessageTracker,
  finishedAgentMessages,
} from "./agentMessages.ts";

type Row = {
  readonly id: string;
  readonly type?: string;
  readonly text?: string;
  readonly streaming?: boolean;
  readonly visibility?: "local" | "inherited" | "synthetic";
  readonly parentItemId?: string | null;
  readonly createdBy?: "user" | "agent" | "system";
  readonly scheduledTaskId?: string;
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
          createdBy: row.createdBy ?? "user",
          scheduledTaskId: row.scheduledTaskId,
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
      latest: { id: "b", markdown: "Text of b.", asked: true },
    });
  });

  it("reports a message once it has finished arriving, and only once", () => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }]));
    expect(tracker.next(thread([{ id: "a" }, { id: "b", streaming: true }])).fresh).toEqual([]);

    const done = thread([{ id: "a" }, { id: "b" }]);
    expect(tracker.next(done).fresh).toEqual([{ id: "b", markdown: "Text of b.", asked: true }]);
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

  it.each([
    { name: "the user's own message", prompt: { type: "user_message" }, asked: true },
    {
      name: "a message another agent or a script sent",
      prompt: { type: "user_message", createdBy: "agent" as const },
      asked: false,
    },
    {
      name: "a scheduled task",
      prompt: { type: "user_message", scheduledTaskId: "task-1" },
      asked: false,
    },
    { name: "a background job finishing", prompt: { type: "notification" }, asked: false },
  ])("marks a reply to $name as asked for: $asked", ({ prompt, asked }) => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }]));
    const fresh = tracker.next(
      thread([
        { id: "a" },
        { id: "mine", type: "user_message" },
        { id: "b" },
        { id: "prompt", ...prompt },
        { id: "tool", type: "tool_call" },
        { id: "sub-prompt", type: "user_message", createdBy: "agent", parentItemId: "tool" },
        { id: "c" },
        { id: "d" },
      ]),
    ).fresh;
    expect(fresh.map((message) => [message.id, message.asked])).toEqual([
      ["b", true],
      ["c", asked],
      ["d", asked],
    ]);
  });

  it("never reports a message that was there at the start, even when the newest one is briefly hidden", () => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }, { id: "b" }, { id: "user", type: "user_message" }]));
    // A new turn starting re-derives the visible rows; the newest message may drop out for an update.
    expect(tracker.next(thread([{ id: "a" }, { id: "user", type: "user_message" }])).fresh).toEqual(
      [],
    );
    expect(
      tracker.next(thread([{ id: "a" }, { id: "b" }, { id: "user", type: "user_message" }])).fresh,
    ).toEqual([]);
  });

  it("reads a message that was still arriving when following started", () => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }, { id: "b", streaming: true }]));
    expect(tracker.next(thread([{ id: "a" }, { id: "b" }])).fresh.map((m) => m.id)).toEqual(["b"]);
  });

  it.each(["Captain, shipshape.", "  captain, SHIPSHAPE \n", "Captain, shipshape"])(
    "never reports the no-op reply %j, nor offers it as the latest message",
    (text) => {
      const tracker = createAgentMessageTracker();
      expect(tracker.next(thread([{ id: "a" }, { id: "quiet", text }])).latest?.id).toBe("a");
      expect(
        tracker.next(thread([{ id: "a" }, { id: "quiet", text }, { id: "b" }, { id: "c", text }]))
          .fresh,
      ).toEqual([{ id: "b", markdown: "Text of b.", asked: true }]);
    },
  );

  it("still reports a reply that only contains the no-op phrase", () => {
    const tracker = createAgentMessageTracker();
    tracker.next(thread([{ id: "a" }]));
    const text = "Captain, shipshape. The build is green, too.";
    expect(tracker.next(thread([{ id: "a" }, { id: "b", text }])).fresh).toEqual([
      { id: "b", markdown: text, asked: true },
    ]);
  });
});

describe("reading on from a message", () => {
  const rows = [
    { id: "a" },
    { id: "sub", parentItemId: "tool" },
    { id: "wake", type: "notification" },
    { id: "b" },
    { id: "c", streaming: true },
  ];

  it("lists the finished agent messages oldest first", () => {
    expect(
      finishedAgentMessages(thread(rows)).map((message) => [message.id, message.asked]),
    ).toEqual([
      ["a", true],
      ["b", false],
    ]);
  });

  it("tells a message is still arriving, and whether it answers the user", () => {
    expect(agentMessageArriving(thread(rows))).toEqual({ asked: false });
    expect(agentMessageArriving(thread(rows.slice(0, 4)))).toBeNull();
  });
});
