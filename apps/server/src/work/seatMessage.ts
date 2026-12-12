import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { lastStartedRun } from "../orchestration-v2/CoordinatorRestartNote.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

/**
 * Fork: sends the work record's seat one message, once for its key, queued after the seat's
 * active turn. A message that started first would make T3 drop a pending continuation of the
 * seat's cut turn, so it waits for that first. The sender answers true when it sent.
 */
export const makeSeatSender = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return Effect.fn("WorkSeat.send")(function* (input: {
    readonly seatId: ThreadId;
    /** Names the message and its command, so a repeat sends nothing. */
    readonly key: string;
    readonly text: string;
    readonly summary: string;
  }) {
    const messageId = MessageId.make(`message:${input.key}`);
    const { messages } = yield* threads.getThreadRecords(input.seatId, ["messages"], {
      messageIds: [messageId],
    });
    if (messages.length > 0) return false;
    const seatRun = lastStartedRun((yield* threads.getThreadRecords(input.seatId, ["runs"])).runs);
    if (seatRun !== undefined && (yield* threads.restartContinuationPending(seatRun)))
      yield* orchestrator.awaitRestartContinuation(seatRun);
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`command:${input.key}`),
      threadId: input.seatId,
      messageId,
      text: input.text,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: input.summary,
        detail: input.text,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
    return true;
  });
});
