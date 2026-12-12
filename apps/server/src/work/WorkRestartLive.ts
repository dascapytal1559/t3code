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
import type { WorkRestartRoster } from "@t3tools/work-client/protocol";
import type { RestartItem } from "@t3tools/work-engine/commands";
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
  waitingOnAnswer,
} from "../orchestration-v2/RestartContinuation.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as WorkRecord from "./WorkRecord.ts";
import { type PassResult, type SeatWake, WorkRestart } from "./WorkRestart.ts";
import { logged, makeRecordSender, makeResumeWait } from "./recordWatchers.ts";

const NUDGE_PREFIX = "message:work-nudge:";
const nudgesOf = (sourceRunId: RunId) => `${NUDGE_PREFIX}${sourceRunId}:`;
const MAX_LISTED = 10;
const ACTOR = "restart pass";
/** How long a start waits for the record's program before its notes go out without the pass. */
const LATEST = "10 minutes";

type OpenAttempt = WorkRestartRoster["attempts"][number];
type Decision = Pick<RestartItem, "action" | "detail">;
const decided = (action: RestartItem["action"], detail?: string): Decision =>
  detail === undefined ? { action } : { action, detail };

const nudgeText = (startedAt: string) =>
  `T3 Code restarted at ${startedAt} and cut your last turn short. T3 could not continue it, so this message does. Continue where you left off. A command or other action that turn started may have finished or may still be running: before you repeat one that changes state, confirm it did not take effect and is not still running. If you cannot tell, say so instead of repeating it.`;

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
        `- ${item.attempt} is lost: ${item.detail ?? "no reason recorded"}. A request is open in \`t3-work requests\`.`,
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

const make = Effect.gen(function* () {
  const record = yield* WorkRecord.WorkRecord;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const serverSettings = yield* ServerSettingsService.ServerSettingsService;
  const watches = yield* FiberSet.make<void, never>();
  const sendToSeat = yield* makeRecordSender;
  const awaitResume = yield* makeResumeWait;

  const startedAt = threads.serverStartedAt.pipe(Effect.map(DateTime.formatIso));
  const requested = threads.restartedFor.pipe(Effect.map((request) => request !== null));
  const engine = (requestId: string) => ({ door: "engine" as const, actor: ACTOR, requestId });

  const lose = Effect.fn("WorkRestart.lose")(function* (attempt: OpenAttempt, detail: string) {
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
      return waitingOnAnswer(projection, source) ? "waiting on an answer" : "its turn had finished";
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
    const at = yield* startedAt;
    const text = nudgeText(at);
    // The nudge counts where the cut turn counted, as T3's own continuation does.
    const causedBy =
      sourceMessage?.causedBy ??
      (sourceMessage?.createdBy === "user"
        ? { threadId: sourceMessage.threadId, runId: source.id, messageId: sourceMessage.id }
        : undefined);
    return yield* threads
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`command:work-nudge:${source.id}:${at}`),
        threadId,
        // One per start: a nudge the server stopped before it started is sent again.
        messageId: MessageId.make(`${nudgesOf(source.id)}${at}`),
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
    const projection = yield* threads.getThreadRecords(
      threadId,
      ["messages", "providerTurns", "runtimeRequests", "turnItems"],
      {
        messageIds: [continuationId, source.userMessageId],
        turnItemTypes: ["secret_request"],
      },
    );
    const message = (id: MessageId) => projection.messages.find((candidate) => candidate.id === id);
    if (message(continuationId) !== undefined) return decided("resumed");
    if (
      runs.some(
        (run) => run.userMessageId.startsWith(nudgesOf(source.id)) && !cancelledBeforeStart(run),
      )
    )
      return decided("nudged");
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
    if (yield* orchestrator.restartLoopStopped(source, runs))
      return decided("lost", "restarts kept cutting its turn, so T3 stopped continuing it");
    return yield* nudge(threadId, source, sourceMessage);
  });

  /** Records one decision about an attempt, opening its request first when it is lost. */
  const settle = Effect.fn("WorkRestart.settle")(function* (
    attempt: OpenAttempt,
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

  const resumeSettled = (threadId: ThreadId) =>
    awaitResume(threadId).pipe(
      logged("The work record could not wait for a continued run", { threadId }),
      Effect.asVoid,
    );

  /** Tells the seat about a worker found lost after its wake went out. */
  const tellSeat = Effect.fn("WorkRestart.tellSeat")(function* (item: RestartItem) {
    const { seat } = yield* record.restartRoster;
    if (seat === null) return;
    const at = yield* startedAt;
    yield* sendToSeat({
      threadId: ThreadId.make(seat.threadId),
      key: `work-lost:${item.attempt}:${at}`,
      text: `After the restart at ${at}, ${item.attempt} is lost: ${item.detail ?? "no reason recorded"}. A request is open in \`t3-work requests\`.`,
      summary: `A worker is lost after the restart: ${item.attempt}`,
    });
  });

  /** Decides a cut run T3 is about to continue once its continuation settles, sent or not. */
  const watch = Effect.fn("WorkRestart.watch")(
    function* (attempt: OpenAttempt, threadId: ThreadId, source: OrchestrationV2Run) {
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
    attempt: OpenAttempt,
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

  const pass = Effect.gen(function* () {
    const roster = yield* record.restartRoster;
    // The seat is the pass's switch: retiring it turns the pass off.
    if (roster.seat === null) return undefined;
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
    const needed = items.some((item) => item.action === "lost" || item.action === "unbound");
    if (roster.seat.wakes === "when-needed" && !needed) {
      return { threadId: ThreadId.make(roster.seat.threadId), text: null } satisfies SeatWake;
    }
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
    Effect.withSpan("WorkRestart.pass"),
    // The restart note must still go to every other coordinator.
    logged("The work record's restart pass failed", {}),
  );

  const reconcile = Effect.fn("WorkRestart.reconcile")(function* (
    tell: (result: PassResult) => Effect.Effect<void>,
  ) {
    const presence = yield* record.presence;
    if (presence === "late") {
      yield* Effect.logInfo("The work record's program is not up yet; its check waits for it");
      yield* FiberSet.run(
        watches,
        Effect.gen(function* () {
          const up = yield* record.awaitProgram(LATEST);
          if (!up) yield* Effect.logWarning("The work record's program did not come up in time");
          yield* tell({ seat: up ? yield* pass : undefined, late: true });
        }),
      );
      return;
    }
    yield* tell({ seat: presence === "here" ? yield* pass : undefined, late: false });
  });

  return WorkRestart.of({ reconcile, resumeSettled, settled: FiberSet.awaitEmpty(watches) });
});

export const layer = Layer.effect(WorkRestart, make);
