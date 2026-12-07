import {
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import {
  buildThreadFeed,
  deriveThreadFeedPresentation,
} from "@t3tools/client-runtime/work-log/thread-feed";
import { activityGroupHasCollapsedSize } from "./thread-feed-item-size";

const threadId = ThreadId.make("thread-firstmate");

function item(id: string, runId: RunId, at: string, ordinal: number) {
  const timestamp = DateTime.makeUnsafe(at);
  return {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: timestamp,
    completedAt: timestamp,
    updatedAt: timestamp,
  };
}

// regression: T3's session-rotation note drew under the live "Working for" row on the phone.
it("measures a fresh session's note so the Working row below it does not draw over it", () => {
  const oldRun = RunId.make("run-old");
  const newRun = RunId.make("run-new");
  const items: OrchestrationV2TurnItem[] = [
    {
      ...item("prompt", oldRun, "2026-12-01T00:00:00.000Z", 0),
      type: "user_message",
      messageId: MessageId.make("prompt"),
      createdBy: "user",
      creationSource: "mobile",
      inputIntent: "turn_start",
      text: "Check the crew",
      attachments: [],
    },
    {
      ...item("reply", oldRun, "2026-12-01T00:01:00.000Z", 1),
      type: "assistant_message",
      messageId: MessageId.make("reply"),
      text: "All quiet.",
      streaming: false,
    },
    {
      ...item("rotation", newRun, "2026-12-01T01:46:00.000Z", 2),
      type: "notification",
      source: { kind: "system" },
      outcome: "updated",
      summary: "T3 started a new session",
      freshContext: true,
      freshContextReason: "cache_expired",
    },
  ];
  const rows = deriveThreadFeedPresentation(
    buildThreadFeed(
      items.map((entry, position) => ({
        position,
        visibility: "local" as const,
        sourceThreadId: threadId,
        sourceItemId: entry.id,
        item: entry,
      })),
    ),
    { runId: newRun, status: "running", startedAt: "2026-12-01T01:46:00.000Z", completedAt: null },
    new Set(),
    new Set(),
    "2026-12-01T01:46:00.000Z",
  );

  const noteIndex = rows.findIndex(
    (row) =>
      row.type === "activity-group" && row.activities[0]?.summary === "T3 started a new session",
  );
  const note = rows[noteIndex];
  expect(rows[noteIndex + 1]).toMatchObject({ type: "run-fold", runId: newRun });
  expect(note?.type).toBe("activity-group");
  if (note?.type !== "activity-group") return;
  expect(activityGroupHasCollapsedSize(note, {})).toBe(false);

  const {
    freshContext: _fresh,
    freshContextReason: _reason,
    ...plainNote
  } = items[2] as Extract<OrchestrationV2TurnItem, { type: "notification" }>;
  const plain = buildThreadFeed([
    {
      position: 0,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: plainNote.id,
      item: plainNote,
    },
  ])[0];
  expect(plain?.type === "activity-group" && activityGroupHasCollapsedSize(plain, {})).toBe(true);
});
