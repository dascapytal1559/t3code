import { type OrchestrationV2Run, ThreadId } from "@t3tools/contracts";
import { seatAgent } from "@t3tools/work-engine/attempts";
import { dueRequests, type RequestListing } from "@t3tools/work-engine/seat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import * as WorkRecord from "./WorkRecord.ts";
import { kept, logged, makeRecordSender } from "./recordWatchers.ts";

const ACTOR = "seat watcher";

/**
 * The run that started the conversation now in a thread: the newest started run that started
 * fresh, or that runs on another provider than the run before it.
 */
export function sessionRun(runs: ReadonlyArray<OrchestrationV2Run>) {
  const begun = runs
    .filter((run) => run.startedAt !== null)
    .toSorted((a, b) => a.ordinal - b.ordinal);
  return begun.findLast(
    (run, index) =>
      run.freshContext === true || begun[index - 1]?.providerInstanceId !== run.providerInstanceId,
  );
}

const dueText = (request: RequestListing) => {
  const owed = `then resolve request ${request.id}; \`t3 work seat\` lists the rest of what you owe.`;
  switch (request.kind) {
    case "report":
      return `A worker reports: ${request.detail}. It is request ${request.id} in the work record (\`${request.key}\`). Act on it, ${owed}`;
    case "attempt-lost":
      return `A worker has gone quiet: ${request.detail}. It is request ${request.id} in the work record (\`${request.key}\`). Look at its thread, ${owed}`;
    default:
      return `Due now: ${request.detail}. It is ${request.kind === "promise" ? "a promise" : "a follow-up"} in the work record (request ${request.id}, \`${request.key}\`, due ${request.dueAt}). Act on it, ${owed}`;
  }
};

const dueSummary = (request: RequestListing) =>
  `${request.kind === "report" ? "Report" : request.kind === "attempt-lost" ? "Gone quiet" : "Due"}: ${request.detail}`;

/**
 * Fork: names to the record the run that started the seat's current conversation, and wakes the
 * seat for each request that fell due. Both are worked out again from T3's records each time, so
 * a missed or repeated event cannot miscount. See fork/README.md, "Work record".
 */
export const watch = Effect.gen(function* () {
  const record = yield* WorkRecord.WorkRecord;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const sendToSeat = yield* makeRecordSender;
  const seat = record.read(seatAgent());

  const noteSession = Effect.fn("WorkSeat.noteSession")(function* (threadId: string) {
    const current = yield* seat;
    if (current?.threadId !== threadId) return;
    // A seat registered ahead of its thread is named once the thread's first run starts.
    if ((yield* orchestrator.getThreadShell(ThreadId.make(threadId))) === null) return;
    const { runs } = yield* threads.getThreadRecords(ThreadId.make(threadId), ["runs"]);
    const run = sessionRun(runs);
    if (run === undefined || run.id === current.sessionRun) return;
    yield* record.execute(
      { type: "seat.session", threadId, runId: run.id },
      {
        door: "engine",
        actor: ACTOR,
        requestId: `seat-session:${threadId}:${current.generation}:${run.id}`,
      },
    );
  });

  const wakeForDue = Effect.fn("WorkSeat.wakeForDue")(function* () {
    const current = yield* seat;
    if (current === undefined) return;
    for (const request of yield* record.read(dueRequests())) {
      // A seat that moved threads hears it again; a send that failed is tried at the next change.
      yield* sendToSeat({
        threadId: ThreadId.make(current.threadId),
        key: `work-due:${request.id}:${request.dueAt}:${current.threadId}`,
        text: dueText(request),
        summary: dueSummary(request),
      }).pipe(
        logged("The work record could not wake the seat for a due request", {
          request: request.id,
        }),
      );
    }
  });

  /** The thread's runs as they start and change: a conversation changes only as a run starts. */
  const startedRuns = (threadId: string) =>
    orchestrator.streamDomainEvents.pipe(
      Stream.filterMap((event) =>
        event.threadId === threadId &&
        (event.type === "run.created" || event.type === "run.updated") &&
        event.payload.startedAt !== null
          ? Result.succeed(event.payload.id)
          : Result.failVoid,
      ),
      Stream.changes,
    );
  // A record it cannot read is logged once and tried again at its next change.
  const registeredSeat = seat.pipe(
    Effect.map((current) => current ?? null),
    logged("The work record could not read its seat"),
  );
  const sessions = record.changes.pipe(
    Stream.mapEffect(() => registeredSeat),
    Stream.filter((current) => current !== undefined),
    Stream.changesWith(
      (a, b) => a?.threadId === b?.threadId && a?.registeredAt === b?.registeredAt,
    ),
    Stream.switchMap((current) =>
      current === null
        ? Stream.empty
        : Stream.merge(Stream.succeed(undefined), startedRuns(current.threadId)).pipe(
            Stream.mapEffect(() =>
              noteSession(current.threadId).pipe(
                logged("The work record could not name the seat's conversation"),
              ),
            ),
          ),
    ),
    Stream.runDrain,
    kept("The work record lost track of the seat's conversations"),
  );
  const dueWakes = record.changes.pipe(
    Stream.mapEffect(() =>
      wakeForDue().pipe(logged("The work record could not wake the seat for a due request")),
    ),
    Stream.runDrain,
  );
  yield* Effect.all([sessions, dueWakes], { concurrency: "unbounded", discard: true });
});

/** Starts watching once the server has started, so a wake cannot overtake the seat's own resume. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
    yield* startup.awaitCommandReady.pipe(Effect.andThen(watch), Effect.ignore, Effect.forkScoped);
  }),
);
