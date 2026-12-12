import {
  CommandId,
  MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type RunId,
  ThreadId,
} from "@t3tools/contracts";
import { runRanAfter } from "@t3tools/shared/orchestrationV2ThreadError";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { type AttemptListing, restartRoster } from "@t3tools/work-engine/attempts";
import type { RestartItem } from "@t3tools/work-engine/commands";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";

import { isNativeMaintenanceCommand } from "../orchestration-v2/CommandPolicy.ts";
import {
  cutByRestart,
  lastStartedRun,
  restartOpening,
} from "../orchestration-v2/CoordinatorRestartNote.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type { ProjectionRecords } from "../orchestration-v2/ProjectionStore.ts";
import {
  cancelledBeforeStart,
  isRestartNoteSource,
  restartContinuationMessageId,
} from "../orchestration-v2/RestartBackgroundNote.ts";
import {
  restartContinuationBlocked,
  restartStopRequested,
} from "../orchestration-v2/RestartContinuation.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as WorkRecord from "./WorkRecord.ts";
import { type SeatWake, WorkRestart } from "./WorkRestart.ts";

const NUDGE_PREFIX = "message:work-nudge:";
const nudgeMessageId = (sourceRunId: RunId) => MessageId.make(`${NUDGE_PREFIX}${sourceRunId}`);
// continueRestartedRun's own limit, so a run T3 gave up on is reported instead of nudged.
const MAX_CONTINUATION_CHAIN = 3;
const CONTINUATION_LOOP_WINDOW_MS = 5 * 60 * 1_000;
const MAX_LISTED = 10;
const ACTOR = "restart pass";

type Decision = Pick<RestartItem, "action" | "detail">;
const decided = (action: RestartItem["action"], detail?: string): Decision =>
  detail === undefined ? { action } : { action, detail };

const nudgeText = (startedAt: string) =>
  `T3 Code restarted at ${startedAt} and cut your last turn short. T3 could not continue it, so this message does. Continue where you left off. A command or other action that turn started may have finished or may still be running: before you repeat one that changes state, confirm it did not take effect and is not still running. If you cannot tell, say so instead of repeating it.`;

/** Whether continueRestartedRun would stop at its chain limit for this run. */
function atChainLimit(runs: ReadonlyArray<OrchestrationV2Run>, source: OrchestrationV2Run) {
  const windowStart =
    DateTime.toEpochMillis(source.completedAt ?? source.requestedAt) - CONTINUATION_LOOP_WINDOW_MS;
  let length = 0;
  for (
    let run: OrchestrationV2Run | undefined = source;
    run?.restartContinuationOfRunId !== undefined && length < MAX_CONTINUATION_CHAIN;
    run = runs.find((candidate) => candidate.id === run?.restartContinuationOfRunId)
  ) {
    if (DateTime.toEpochMillis(run.requestedAt) < windowStart) break;
    length += 1;
  }
  return length >= MAX_CONTINUATION_CHAIN;
}

/** The run a chain of restart continuations started from. */
function chainRoot(runs: ReadonlyArray<OrchestrationV2Run>, source: OrchestrationV2Run) {
  const seen = new Set<RunId>();
  let run = source;
  while (!seen.has(run.id)) {
    seen.add(run.id);
    const parent = runs.find((candidate) => candidate.id === run.restartContinuationOfRunId);
    if (parent === undefined) break;
    run = parent;
  }
  return run;
}

const listed = (attempts: ReadonlyArray<string>) =>
  [
    ...attempts.slice(0, MAX_LISTED),
    ...(attempts.length > MAX_LISTED ? [`and ${attempts.length - MAX_LISTED} more`] : []),
  ].join(", ");

/** The seat's wake: what the pass found, and whether anything needs the seat. */
function seatText(input: {
  readonly startedAt: string;
  readonly requested: boolean;
  readonly open: number;
  readonly items: ReadonlyArray<RestartItem>;
}): string {
  const of = (action: RestartItem["action"]) =>
    input.items.filter((item) => item.action === action);
  const group = (action: RestartItem["action"], lead: string) => {
    const items = of(action);
    return items.length === 0
      ? []
      : [
          `- ${lead}: ${listed(items.map((item) => (item.detail === undefined ? item.attempt : `${item.attempt} (${item.detail})`)))}.`,
        ];
  };
  const needs = [
    ...of("unbound").map(
      (item) =>
        `- ${item.attempt}: its launch never returned a thread. Run the launch again; the attempt id makes it safe to repeat.`,
    ),
    ...of("lost").map(
      (item) =>
        `- ${item.attempt} is lost: ${item.detail ?? "no reason recorded"}. A request is open in \`t3 work requests\`.`,
    ),
  ];
  return [
    ...restartOpening(input.startedAt, input.requested),
    input.open === 0
      ? "The work record has no open attempts."
      : `The work record checked its ${input.open} open attempts.`,
    ...group("resuming", "T3 is continuing the cut turns of"),
    ...group("nudged", "Nudged once, because T3 could not continue them"),
    ...group("held", "Left alone, because T3 holds them"),
    ...group("archived", "Archived with the attempt still open"),
    ...(needs.length === 0
      ? [
          "Nothing needs you. Restart what your own session needs, then end this turn without a message to the user.",
        ]
      : [
          "Needs you:",
          ...needs,
          "Restart what your own session needs, and act on what needs you.",
        ]),
  ].join("\n");
}

const logged =
  (what: string, context: Record<string, unknown>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | undefined, never, R> =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning(what, { ...context, cause }).pipe(Effect.as(undefined)),
      ),
    );

const make = Effect.gen(function* () {
  const record = yield* WorkRecord.WorkRecord;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const serverSettings = yield* ServerSettingsService.ServerSettingsService;
  const watches = yield* FiberSet.make<void, never>();

  const startedAt = threads.serverStartedAt.pipe(Effect.map(DateTime.formatIso));
  const requested = threads.restartedFor.pipe(Effect.map((request) => request !== null));
  const engine = (requestId: string) => ({ door: "engine" as const, actor: ACTOR, requestId });

  const lose = Effect.fn("WorkRestart.lose")(function* (attempt: AttemptListing, detail: string) {
    const result = yield* record.execute(
      { type: "attempt.lost", id: attempt.id, detail },
      engine(`attempt-lost:${attempt.id}:${yield* startedAt}`),
    );
    return result.opened === true;
  });

  const note = Effect.fn("WorkRestart.note")(function* (
    items: ReadonlyArray<RestartItem>,
    requestId: string,
  ) {
    yield* record.execute(
      {
        type: "restart.record",
        startedAt: yield* startedAt,
        requested: yield* requested,
        items,
      },
      engine(requestId),
    );
  });

  /** Why T3 holds a cut run it will not continue, or undefined when nothing holds it. */
  const heldBy = Effect.fn("WorkRestart.heldBy")(function* (
    projection: ProjectionRecords<"providerTurns" | "runtimeRequests" | "turnItems">,
    source: OrchestrationV2Run,
    sourceMessage: OrchestrationV2ConversationMessage | undefined,
  ) {
    const { thread } = projection;
    const settings = yield* serverSettings.getSettings.pipe(Effect.orElseSucceed(() => null));
    if (
      settings === null ||
      !resolveProjectSettings(settings, thread.projectId).settings.continueThreadsAfterServerUpdate
    )
      return "this project's threads are not continued after a restart";
    const now = yield* DateTime.now;
    if (
      restartContinuationBlocked(
        projection,
        source,
        now,
        isRestartNoteSource(source, projection.providerTurns),
      )
    ) {
      if (thread.snoozedUntil != null && DateTime.isGreaterThan(thread.snoozedUntil, now))
        return "snoozed";
      if (thread.settledOverride === "settled") return "settled";
      const waiting =
        projection.runtimeRequests.some((request) => request.status === "pending") ||
        projection.turnItems.some(
          (item) => item.type === "secret_request" && item.secretStatus === "pending",
        );
      return waiting ? "waiting on an answer" : "its turn had finished";
    }
    if (yield* restartStopRequested(threads.getThreadRecords, thread, source))
      return "a Stop was asked for";
    if (sourceMessage !== undefined && isNativeMaintenanceCommand(sourceMessage))
      return "its turn was a maintenance command";
    return undefined;
  });

  const nudge = Effect.fn("WorkRestart.nudge")(function* (
    threadId: ThreadId,
    source: OrchestrationV2Run,
    sourceMessage: OrchestrationV2ConversationMessage | undefined,
  ) {
    const text = nudgeText(yield* startedAt);
    // The nudge counts where the cut turn counted, as T3's own continuation does.
    const causedBy =
      sourceMessage?.causedBy ??
      (sourceMessage?.createdBy === "user"
        ? { threadId: sourceMessage.threadId, runId: source.id, messageId: sourceMessage.id }
        : undefined);
    return yield* threads
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`command:work-nudge:${source.id}`),
        threadId,
        messageId: nudgeMessageId(source.id),
        text,
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "T3 Code restarted, and the work record continued this turn",
          detail: text,
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
        ...(causedBy === undefined ? {} : { causedBy }),
      })
      .pipe(
        Effect.as(decided("nudged")),
        Effect.catchTags({
          ThreadManagementProviderInstanceDisabledError: () =>
            Effect.succeed(decided("lost", "its provider is turned off, so a nudge cannot start")),
          OrchestratorRuntimeModeAboveCeilingError: () =>
            Effect.succeed(
              decided("lost", "its access is above the project's ceiling, so a nudge cannot start"),
            ),
        }),
      );
  });

  /** What to do for a cut run T3 is not continuing: hold it, nudge it once, or report it lost. */
  const decide = Effect.fn("WorkRestart.decide")(function* (
    threadId: ThreadId,
    sourceRunId: RunId,
  ) {
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
    const source = runs.find((run) => run.id === sourceRunId);
    if (source === undefined) return undefined;
    const continuationId = restartContinuationMessageId(source.id);
    const nudgeId = nudgeMessageId(source.id);
    const projection = yield* threads.getThreadRecords(
      threadId,
      ["messages", "providerTurns", "runtimeRequests", "turnItems"],
      {
        messageIds: [continuationId, nudgeId, source.userMessageId],
        turnItemTypes: ["secret_request"],
      },
    );
    const message = (id: MessageId) => projection.messages.find((candidate) => candidate.id === id);
    if (message(continuationId) !== undefined) return decided("resumed");
    if (message(nudgeId) !== undefined) return decided("nudged");
    // Anything else that started since owns the thread now, as continueRestartedRun also checks.
    if (
      runs.some(
        (run) =>
          run.id !== source.id &&
          run.status !== "queued" &&
          !cancelledBeforeStart(run) &&
          runRanAfter(run, source),
      )
    )
      return undefined;
    if (projection.thread.deletedAt !== null) return decided("lost", "its thread was deleted");
    if (projection.thread.archivedAt !== null) return decided("archived");
    const sourceMessage = message(source.userMessageId);
    const held = yield* heldBy(projection, source, sourceMessage);
    if (held !== undefined) return decided("held", held);
    if (chainRoot(runs, source).userMessageId.startsWith(NUDGE_PREFIX))
      return decided("lost", "the turn its nudge started was cut too");
    if (atChainLimit(runs, source))
      return decided("lost", "restarts cut it 3 times in 5 minutes, so it is not continued again");
    return yield* nudge(threadId, source, sourceMessage);
  });

  /** Records one decision about an attempt, opening its request first when it is lost. */
  const settle = Effect.fn("WorkRestart.settle")(function* (
    attempt: AttemptListing,
    decision: Decision,
  ) {
    const opened =
      decision.action === "lost"
        ? yield* lose(attempt, decision.detail ?? "no reason recorded")
        : false;
    return {
      item: { attempt: attempt.id, threadId: attempt.threadId, ...decision } satisfies RestartItem,
      opened,
    };
  });

  /** Tells the seat about a worker found lost after its wake went out. */
  const tellSeat = Effect.fn("WorkRestart.tellSeat")(function* (item: RestartItem) {
    const { seat } = yield* record.read(restartRoster());
    if (seat === null) return;
    const seatId = ThreadId.make(seat.threadId);
    const seatRun = lastStartedRun((yield* threads.getThreadRecords(seatId, ["runs"])).runs);
    // A message that started first would make T3 drop the seat's own pending continuation.
    if (seatRun !== undefined && (yield* threads.restartContinuationPending(seatRun)))
      yield* orchestrator.awaitRestartContinuation(seatRun);
    const at = yield* startedAt;
    const messageId = MessageId.make(`message:work-lost:${item.attempt}:${at}`);
    const { messages } = yield* threads.getThreadRecords(seatId, ["messages"], {
      messageIds: [messageId],
    });
    if (messages.length > 0) return;
    const text = `After the restart at ${at}, ${item.attempt} is lost: ${item.detail ?? "no reason recorded"}. A request is open in \`t3 work requests\`.`;
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`command:work-lost:${item.attempt}:${at}`),
      threadId: seatId,
      messageId,
      text,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: `A worker is lost after the restart: ${item.attempt}`,
        detail: text,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
  });

  /** Decides a cut run T3 is about to continue once its continuation settles, sent or not. */
  const watch = Effect.fn("WorkRestart.watch")(
    function* (attempt: AttemptListing, threadId: ThreadId, source: OrchestrationV2Run) {
      yield* orchestrator.awaitRestartContinuation(source);
      const decision = yield* decide(threadId, source.id);
      if (decision === undefined) return;
      const { item, opened } = yield* settle(attempt, decision);
      yield* note([item], `restart:${yield* startedAt}:${attempt.id}`);
      if (opened) yield* tellSeat(item);
    },
    (effect, attempt) =>
      effect.pipe(
        logged("The work record could not decide a continued run", { attempt: attempt.id }),
        Effect.asVoid,
      ),
  );

  /** What the pass does for one open attempt at start-up; undefined leaves it alone. */
  const atStart = Effect.fn("WorkRestart.atStart")(function* (
    attempt: AttemptListing,
    shell: OrchestrationV2ThreadShell | undefined,
  ) {
    if (attempt.threadId === null) return decided("unbound");
    // Shells leave deleted threads out.
    if (shell === undefined) return decided("lost", "its thread is gone");
    if (shell.archivedAt !== null) return decided("archived");
    if (!cutByRestart(shell)) return undefined;
    const source = lastStartedRun((yield* threads.getThreadRecords(shell.id, ["runs"])).runs);
    if (source === undefined || source.status !== "cancelled") return undefined;
    if (yield* threads.restartContinuationPending(source)) {
      yield* FiberSet.run(watches, watch(attempt, shell.id, source));
      return decided("resuming");
    }
    return yield* decide(shell.id, source.id);
  });

  const reconcile = Effect.gen(function* () {
    const roster = yield* record.read(restartRoster());
    if (roster.seat === null && roster.attempts.length === 0) return undefined;
    const threadIds = roster.attempts.flatMap((attempt) =>
      attempt.threadId === null ? [] : [ThreadId.make(attempt.threadId)],
    );
    const snapshot =
      threadIds.length === 0 ? undefined : yield* threads.getShellSnapshot({ threadIds });
    const shells = new Map(
      [...(snapshot?.threads ?? []), ...(snapshot?.archivedThreads ?? [])].map(
        (shell) => [shell.id, shell] as const,
      ),
    );
    const items: Array<RestartItem> = [];
    for (const attempt of roster.attempts) {
      const shell =
        attempt.threadId === null ? undefined : shells.get(ThreadId.make(attempt.threadId));
      const settled = yield* atStart(attempt, shell).pipe(
        Effect.flatMap((decision) =>
          decision === undefined ? Effect.undefined : settle(attempt, decision),
        ),
        logged("The work record could not check a worker", { attempt: attempt.id }),
      );
      if (settled !== undefined) items.push(settled.item);
    }
    const at = yield* startedAt;
    yield* note(items, `restart:${at}`);
    if (roster.seat === null) return undefined;
    return {
      threadId: ThreadId.make(roster.seat.threadId),
      text: seatText({
        startedAt: at,
        requested: yield* requested,
        open: roster.attempts.length,
        items,
      }),
    } satisfies SeatWake;
  }).pipe(
    Effect.withSpan("WorkRestart.reconcile"),
    // The restart note must still go to every other coordinator.
    logged("The work record's restart pass failed", {}),
  );

  return WorkRestart.of({ reconcile, settled: FiberSet.awaitEmpty(watches) });
});

export const layer = Layer.effect(WorkRestart, make);
