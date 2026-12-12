import {
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { WorkAttempt } from "@t3tools/work-client/protocol";
import type { WorkCommandOf } from "@t3tools/work-engine/commands";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { lastStartedRun } from "../orchestration-v2/CoordinatorRestartNote.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import * as WorkRecord from "./WorkRecord.ts";
import { kept, logged, makeRecordSender, newRequestId } from "./recordWatchers.ts";

const ACTOR = "worker watcher";

export type Observation = Omit<WorkCommandOf<"attempt.observe">, "type" | "id">;

const instant = (time: DateTime.DateTime | string) =>
  DateTime.formatIso(typeof time === "string" ? DateTime.makeUnsafe(time) : time);

/**
 * What a worker's thread is doing, for the work record. Each state keeps the time it began from
 * T3's own fields, so seeing the same thread again says the same thing.
 */
function observation(
  shell: OrchestrationV2ThreadShell | null,
  continuing: boolean,
  boundAt: string,
  nowMs: number,
): Observation {
  if (shell === null || shell.deletedAt !== null) {
    return { state: "gone", since: shell?.deletedAt ? instant(shell.deletedAt) : boundAt };
  }
  const ended = instant(shell.latestRunCompletedAt ?? shell.createdAt);
  const request = shell.pendingRuntimeRequest;
  if (request !== null && request.blocking !== false) {
    return { state: "asking", since: instant(request.createdAt) };
  }
  const background = shell.pendingBackgroundTasks ?? [];
  if (backgroundWorkNeedsUserAction(background)) {
    return { state: "asking", since: ended };
  }
  if (
    shell.activeRunId !== null ||
    backgroundWorkHoldsCompletion(background) ||
    (shell.runningSubagentCount ?? 0) > 0 ||
    shell.blockedOnThreadWait === true
  ) {
    return {
      state: "running",
      since: instant(shell.activityRunStartedAt ?? shell.latestRunStartedAt ?? shell.createdAt),
    };
  }
  if (shell.archivedAt !== null) return { state: "archived", since: instant(shell.archivedAt) };
  if (continuing) return { state: "continuing", since: ended };
  if (shell.status === "failed" && shell.lastErrorClass === "usage_limit") {
    const reset = shell.usageLimitResetAt ?? null;
    if (reset !== null) return { state: "usage-limit", since: ended, until: instant(reset) };
  }
  const snoozed = shell.snoozedUntil ?? null;
  if (snoozed !== null && DateTime.toEpochMillis(snoozed) > nowMs) {
    return {
      state: "snoozed",
      since: instant(shell.snoozedAt ?? shell.createdAt),
      until: instant(snoozed),
    };
  }
  return { state: "idle", since: ended };
}

// What can change a worker's state; streamed items, messages and checkpoints cannot.
const affectsWorker = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  event.type === "provider-thread.updated" ||
  event.type === "subagent.updated";

const NUDGE_TEXT =
  "The work record has seen nothing hold your task for 10 minutes: no turn running, no work you wait on, and no wait you reported. If you are still on it, carry on and report where it stands with `t3_work_report`. If you are waiting, report `working` with the wait. If you are done or stuck, report that. This is the only nudge: next time, firstmate is asked about you.";

/**
 * Fork: tells the work record what each worker's thread is doing, and nudges a worker the
 * record found nobody holding. Both are worked out again from T3's records each time, so a
 * missed or repeated event cannot mislead. See fork/README.md, "Work record".
 */
export const watch = Effect.gen(function* () {
  const record = yield* WorkRecord.WorkRecord;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const send = yield* makeRecordSender;
  const workers = yield* Ref.make<ReadonlyArray<WorkAttempt>>([]);
  // Observations run one at a time, so an older one cannot land after a newer one.
  const oneAtATime = yield* Semaphore.make(1);
  const told = new Map<
    string,
    { readonly key: string; readonly requestId: string; readonly heard: boolean }
  >();

  const continuationPending = Effect.fn("WorkAttempts.continuationPending")(function* (
    threadId: ThreadId,
  ) {
    const run = lastStartedRun((yield* threads.getThreadRecords(threadId, ["runs"])).runs);
    return run !== undefined && (yield* threads.restartContinuationPending(run));
  });

  const look = Effect.fn("WorkAttempts.look")(function* (threadId: ThreadId, boundAt: string) {
    const shell = yield* orchestrator.getThreadShell(threadId);
    const cut = shell !== null && shell.activeRunId === null && shell.status !== "idle";
    return observation(
      shell,
      cut && (yield* continuationPending(threadId)),
      boundAt,
      DateTime.toEpochMillis(yield* DateTime.now),
    );
  });

  /** Fails only when the record cannot be told: a worker of its own trouble is logged. */
  const observe = Effect.fn("WorkAttempts.observe")(function* (attempt: WorkAttempt) {
    if (attempt.threadId === null || attempt.boundAt === null) return;
    const logFailure = logged("The work record could not hear what a worker is doing", {
      attempt: attempt.id,
    });
    const seen = yield* look(ThreadId.make(attempt.threadId), attempt.boundAt).pipe(logFailure);
    if (seen === undefined) return;
    const key = `${seen.state}|${seen.since}|${seen.until ?? ""}`;
    const last = told.get(attempt.id);
    if (last?.key === key && last.heard) return;
    // Asked again because the answer was lost, it is the same news under the same id.
    const requestId =
      last?.key === key ? last.requestId : yield* newRequestId(`observe:${attempt.id}`);
    told.set(attempt.id, { key, requestId, heard: false });
    const heard = yield* record
      .execute(
        { type: "attempt.observe", id: attempt.id, ...seen },
        { door: "engine", actor: ACTOR, requestId },
      )
      .pipe(Effect.catchTags({ WorkRefused: (refused) => Effect.fail(refused).pipe(logFailure) }));
    if (heard !== undefined) told.set(attempt.id, { key, requestId, heard: true });
  }, oneAtATime.withPermits(1));

  const nudge = Effect.fn("WorkAttempts.nudge")(function* () {
    for (const attempt of yield* record.nudgesOwed) {
      yield* send({
        threadId: ThreadId.make(attempt.threadId),
        key: `work-lapse:${attempt.id}:${attempt.nudgeFor}`,
        text: NUDGE_TEXT,
        summary: "The work record asks where this task stands",
      }).pipe(logged("The work record could not nudge a worker", { attempt: attempt.id }));
    }
  });

  // A record it cannot read is logged once and tried again at its next change.
  const changes = record.changes.pipe(
    Stream.mapEffect(() =>
      Effect.gen(function* () {
        const attempts = yield* record.listAttempts;
        yield* Ref.set(workers, attempts);
        yield* Effect.forEach(attempts, observe, { discard: true });
        yield* nudge();
      }).pipe(logged("The work record could not read its workers")),
    ),
    Stream.runDrain,
  );
  const events = orchestrator.streamDomainEvents.pipe(
    Stream.filter(affectsWorker),
    Stream.mapEffect((event) =>
      Ref.get(workers).pipe(
        Effect.flatMap((attempts) =>
          Effect.forEach(
            attempts.filter((attempt) => attempt.threadId === event.threadId),
            observe,
            { discard: true },
          ),
        ),
        // Its return is a change, which tells it of every worker, so no event waits for it here.
        Effect.tapError(() => Ref.set(workers, [])),
        logged("The work record could not hear what its workers are doing"),
      ),
    ),
    Stream.runDrain,
    kept("The work record lost track of its workers' threads"),
  );
  yield* Effect.all([changes, events], { concurrency: "unbounded", discard: true });
});

/**
 * Starts watching once the server has started, so T3's own restart pass has decided first.
 * Nothing starts it yet: `server.ts` says what connects it.
 *
 * @public
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
    yield* startup.awaitCommandReady.pipe(Effect.andThen(watch), Effect.ignore, Effect.forkScoped);
  }),
);
