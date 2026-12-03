import {
  ComposerContextId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type ChatAttachment,
  type OrchestrationV2ThreadProjection,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { foldQueuedMessageContent, queuedMessageFoldTarget } from "./QueuedMessageFold.ts";

const at = (time: string) => DateTime.makeUnsafe(`2026-01-01T${time}Z`);
const image = (id: string): ChatAttachment => ({
  type: "image",
  id,
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: 128,
});
const mention = (id: string) => ({
  version: 1 as const,
  contextId: ComposerContextId.make(id),
  label: id,
  kind: "mention" as const,
  path: `/src/${id}.ts`,
});
const user = { createdBy: "user" as const };

function projectionOf(
  entries: ReadonlyArray<{
    readonly id: string;
    readonly position: number;
    readonly message?: Record<string, unknown>;
    readonly run?: Record<string, unknown>;
  }>,
) {
  return {
    runs: entries.map((entry) => ({
      id: `run:${entry.id}`,
      ordinal: entry.position,
      queuePosition: entry.position,
      requestedAt: at(`10:0${entry.position}:00`),
      status: "queued",
      userMessageId: `message:${entry.id}`,
      ...entry.run,
    })),
    messages: entries.map((entry) => ({
      id: `message:${entry.id}`,
      createdBy: "user",
      creationSource: "web",
      text: entry.id,
      attachments: [],
      ...entry.message,
    })),
    turnItems: [],
  } as unknown as Pick<OrchestrationV2ThreadProjection, "runs" | "messages" | "turnItems">;
}

describe("queued message fold target", () => {
  it("joins the sender's last queued message, past automatic wakes queued after it", () => {
    const projection = projectionOf([
      { id: "older", position: 1 },
      { id: "last", position: 2 },
      {
        id: "wake",
        position: 3,
        message: {
          createdBy: "agent",
          creationSource: "server",
          notification: { source: { kind: "monitor" }, outcome: "updated", summary: "Wake" },
        },
      },
    ]);
    expect(queuedMessageFoldTarget(projection, user)?.run.id).toBe("run:last");
  });

  it("leaves a message from another sender, or behind one, to queue on its own", () => {
    const agentLast = projectionOf([
      { id: "mine", position: 1 },
      {
        id: "agent",
        position: 2,
        message: { createdBy: "agent", creationSource: "mcp", senderThreadId: "thread:a" },
      },
    ]);
    expect(queuedMessageFoldTarget(agentLast, user)).toBeUndefined();
    expect(
      queuedMessageFoldTarget(agentLast, {
        createdBy: "agent",
        senderThreadId: ThreadId.make("thread:b"),
      }),
    ).toBeUndefined();
    expect(
      queuedMessageFoldTarget(agentLast, {
        createdBy: "agent",
        senderThreadId: ThreadId.make("thread:a"),
      })?.run.id,
    ).toBe("run:agent");
  });

  it("waits while a steer the provider has not read could still queue behind the message", () => {
    const projection = projectionOf([{ id: "queued", position: 1 }]);
    const steer = { type: "user_message", status: "pending", inputIntent: "steer" };
    expect(
      queuedMessageFoldTarget({ ...projection, turnItems: [steer] } as never, user),
    ).toBeUndefined();
    expect(
      queuedMessageFoldTarget(
        { ...projection, turnItems: [{ ...steer, status: "completed" }] } as never,
        user,
      )?.run.id,
    ).toBe("run:queued");
  });

  it.each([
    ["a slash command", { message: { text: "/compact" } }],
    ["T3's own message", { message: { createdBy: "agent", creationSource: "server" } }],
    ["a provider's message", { message: { createdBy: "agent", creationSource: "provider" } }],
    ["a guest's words", { message: { context: { version: 1, records: [], guest: {} } } }],
    ["a scheduled task", { message: { scheduledTaskId: "task:1" } }],
    ["a crew note", { message: { crewNote: { threadId: "thread:fm", kind: "action" } } }],
    ["a parked steer", { run: { steerWhenReadyRunId: "run:active" } }],
    ["a result request", { run: { outputSchema: { type: "object" } } }],
    ["a fresh session", { run: { freshContext: true } }],
    ["a plan implementation", { run: { sourcePlanRef: { threadId: "t", planId: "p" } } }],
    ["a delegated task's run", { run: { delegatedTaskId: "node:task" } }],
  ])("never joins %s", (_name, overrides) => {
    const projection = projectionOf([{ id: "queued", position: 1, ...overrides }]);
    const queuedBy = (projection.messages[0]?.createdBy ?? "user") as "user" | "agent";
    expect(queuedMessageFoldTarget(projection, { createdBy: queuedBy })).toBeUndefined();
  });
});

describe("folded queued message content", () => {
  it("keeps both texts in order as paragraphs, with every file and context record", () => {
    const folded = foldQueuedMessageContent(
      {
        text: "First thought.\n",
        attachments: [image("a"), image("shared")],
        context: { version: 1, records: [mention("one")] },
      },
      {
        text: "  Second thought.",
        attachments: [image("shared"), image("b")],
        context: { version: 1, listening: true, records: [mention("one"), mention("two")] },
      },
    );
    expect(folded).toEqual({
      text: "First thought.\n\nSecond thought.",
      attachments: [image("a"), image("shared"), image("b")],
      context: { version: 1, listening: true, records: [mention("one"), mention("two")] },
    });
  });

  it("adds no blank paragraph for a file-only message and no context when neither had one", () => {
    expect(
      foldQueuedMessageContent(
        { text: "Look at this", attachments: [] },
        { text: "", attachments: [image("a")] },
      ),
    ).toEqual({ text: "Look at this", attachments: [image("a")] });
  });

  it("queues the new message on its own when the joined one would carry too many files", () => {
    const files = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => image(`${prefix}${index}`));
    expect(
      foldQueuedMessageContent(
        { text: "a", attachments: files("a", PROVIDER_SEND_TURN_MAX_ATTACHMENTS) },
        { text: "b", attachments: files("b", 1) },
      ),
    ).toBeUndefined();
  });

  it("queues the new message on its own when the joined text would be too long to send", () => {
    const half = "a".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS / 2);
    expect(
      foldQueuedMessageContent({ text: half, attachments: [] }, { text: half, attachments: [] }),
    ).toBeUndefined();
    expect(
      foldQueuedMessageContent(
        { text: half.slice(1), attachments: [] },
        { text: half.slice(1), attachments: [] },
      )?.text,
    ).toHaveLength(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
  });
});
