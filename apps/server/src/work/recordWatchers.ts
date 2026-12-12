import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";

import { lastStartedRun } from "../orchestration-v2/CoordinatorRestartNote.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

/**
 * Fork: a request id used once. The record answers an id it has seen without acting again, so
 * news that can be the same twice, such as a worker running again, needs a new one each time.
 */
export const newRequestId = Effect.fnUntraced(function* (about: string) {
  const random = yield* Random.nextIntBetween(0, 0x7fffffff);
  return `${about}:${yield* Clock.currentTimeMillis}-${random}`;
});

/**
 * Fork: waits until T3 has continued a thread's cut turn, or has decided not to. A message that
 * started first would make T3 drop that continuation.
 */
export const makeResumeWait = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return Effect.fn("WorkRecord.awaitResume")(function* (threadId: ThreadId) {
    const run = lastStartedRun((yield* threads.getThreadRecords(threadId, ["runs"])).runs);
    if (run !== undefined && (yield* threads.restartContinuationPending(run)))
      yield* orchestrator.awaitRestartContinuation(run);
  });
});

/**
 * Fork: sends a thread one message from the work record, the seat's or a worker's, once for its
 * key, queued after the thread's active turn and any continuation T3 has pending. The sender
 * answers true when it sent.
 */
export const makeRecordSender = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const awaitResume = yield* makeResumeWait;
  return Effect.fn("WorkRecord.send")(function* (input: {
    readonly threadId: ThreadId;
    /** Names the message and its command, so a repeat sends nothing. */
    readonly key: string;
    readonly text: string;
    readonly summary: string;
  }) {
    const messageId = MessageId.make(`message:${input.key}`);
    const { messages } = yield* threads.getThreadRecords(input.threadId, ["messages"], {
      messageIds: [messageId],
    });
    if (messages.length > 0) return false;
    yield* awaitResume(input.threadId);
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`command:${input.key}`),
      threadId: input.threadId,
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

/** Logs a step that failed, so the watcher goes on to the next change rather than ending. */
export const logged =
  (what: string, context: Record<string, unknown> = {}) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | undefined, never, R> =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning(what, { ...context, cause }).pipe(Effect.as(undefined)),
      ),
    );

/** Restarts a watcher whose event stream failed, after a pause. */
export const kept =
  (what: string) =>
  <E, R>(effect: Effect.Effect<void, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning(what, { cause }).pipe(Effect.andThen(Effect.sleep("10 seconds"))),
      ),
      Effect.forever,
    );
