import { runRanAfter } from "@t3tools/shared/orchestrationV2ThreadError";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type RestartRequest,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSettingsService from "../serverSettings.ts";
import * as WorkRestart from "../work/WorkRestart.ts";
import { neverStarted } from "./RestartBackgroundNote.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const MAX_NOTE_CREW = 10;

/** Started and ended cancelled without a Stop: the restart cut it, as continueRestartedRun assumes. */
export function cutByRestart(thread: OrchestrationV2ThreadShell): boolean {
  return (
    thread.status === "cancelled" &&
    thread.latestRunStartedAt != null &&
    thread.latestRunStopRequested !== true
  );
}

interface Roster {
  readonly settings: ServerSettings;
  readonly nowMs: number;
  readonly startedAt: string;
  readonly restartedFor: RestartRequest | null;
  readonly live: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly crewOf: ReadonlyMap<ThreadId | undefined, ReadonlyArray<OrchestrationV2ThreadShell>>;
  readonly pinnedProjects: ReadonlySet<ProjectId>;
}

const loadRoster = Effect.gen(function* () {
  const settings = yield* (yield* ServerSettingsService.ServerSettingsService).getSettings.pipe(
    Effect.orElseSucceed(() => null),
  );
  if (!settings) return undefined;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const live = (yield* threads.getShellSnapshot()).threads.filter(
    (thread) => thread.archivedAt === null && thread.deletedAt === null,
  );
  return {
    settings,
    nowMs: DateTime.toEpochMillis(yield* DateTime.now),
    startedAt: DateTime.formatIso(yield* threads.serverStartedAt),
    restartedFor: yield* threads.restartedFor,
    live,
    crewOf: Map.groupBy(
      live.filter((thread) => thread.crewOf !== undefined),
      (thread) => thread.crewOf,
    ),
    pinnedProjects: new Set(
      live.filter((thread) => thread.coordinator === true).map((thread) => thread.projectId),
    ),
  } satisfies Roster;
});

/** The last run that started, the one restartContinuationRun picks. */
export function lastStartedRun(
  runs: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run | undefined {
  return runs.reduce<OrchestrationV2Run | undefined>(
    (latest, run) =>
      run.status !== "queued" && !neverStarted(run) && (!latest || runRanAfter(run, latest))
        ? run
        : latest,
    undefined,
  );
}

/** How every note to a coordinator opens; FirstMate matches it against t3_restart_status. */
export function restartOpening(startedAt: string, requested: boolean): ReadonlyArray<string> {
  return [
    `The T3 server restarted at ${startedAt}.`,
    ...(requested
      ? []
      : [
          "No restart request was found. It may have crashed, been restarted by hand, or followed a machine restart or an app upgrade.",
        ]),
  ];
}

const asleep = (roster: Roster, coordinator: OrchestrationV2ThreadShell) =>
  (coordinator.snoozedUntil != null &&
    DateTime.toEpochMillis(coordinator.snoozedUntil) > roster.nowMs) ||
  !resolveProjectSettings(roster.settings, coordinator.projectId).settings
    .continueThreadsAfterServerUpdate;

/**
 * The note a coordinator is owed for this server start, or undefined. A pinned one is owed one
 * even when busy or crewless. Beside a pin, an unpinned one needs a cut crew run, so stale
 * sessions stay asleep.
 */
function owedNote(roster: Roster, coordinator: OrchestrationV2ThreadShell): string | undefined {
  const crew = roster.crewOf.get(coordinator.id) ?? [];
  const cutCrew = crew.filter(cutByRestart);
  if (
    (coordinator.coordinator !== true &&
      ((roster.pinnedProjects.has(coordinator.projectId) ? cutCrew : crew).length === 0 ||
        coordinator.activeRunId !== null ||
        coordinator.status === "queued")) ||
    asleep(roster, coordinator)
  )
    return undefined;
  const omitted = cutCrew.length - MAX_NOTE_CREW;
  return [
    ...restartOpening(roster.startedAt, roster.restartedFor !== null),
    ...(cutCrew.length === 0
      ? ["None of your crew threads had a run interrupted."]
      : [
          "These crew threads had runs interrupted:",
          ...cutCrew
            .slice(0, MAX_NOTE_CREW)
            .map((thread) => `- ${thread.title.replaceAll(/\s+/g, " ").trim()} (${thread.id})`),
          ...(omitted > 0 ? [`- and ${omitted} more`] : []),
        ]),
    "That ended your session, and whatever lived only in it, such as background commands, waits and monitors, is gone. Run your session-start steps again, check what is still running, and report.",
  ].join("\n");
}

const logNoteFailure = <A, E, R>(effect: Effect.Effect<A, E, R>, threadId: ThreadId) =>
  effect.pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("Failed to tell a coordinator the server restarted", {
            threadId,
            cause,
          }),
    ),
  );

const sendNote = Effect.fn("CoordinatorRestartNote.sendNote")(
  function* (startedAt: string, coordinatorId: ThreadId, text: string) {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    // It counts where the work the restart installs counts; an older request names its cause.
    const request = yield* threads.restartedFor;
    const usageOrigin = request?.usageOrigin;
    const causedBy = usageOrigin === undefined ? request?.causedBy : undefined;
    const messageId = MessageId.make(`message:restart-note:${coordinatorId}:${startedAt}`);
    const { messages } = yield* threads.getThreadRecords(coordinatorId, ["messages"], {
      messageIds: [messageId],
    });
    if (messages.some((message) => message.id === messageId)) return;
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`command:restart-note:${coordinatorId}:${startedAt}`),
      threadId: coordinatorId,
      messageId,
      text,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: "T3 Code restarted and told this thread about its crew",
        detail: text,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
      ...(causedBy === undefined ? {} : { causedBy }),
      ...(usageOrigin === undefined ? {} : { usageOrigin }),
    });
  },
  (effect, _startedAt, threadId) => logNoteFailure(effect, threadId),
);

/** Whether T3 is about to resume this thread's last run, the one restartContinuationRun picks. */
const resumePending = Effect.fn("CoordinatorRestartNote.resumePending")(function* (
  threadId: ThreadId,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const source = lastStartedRun((yield* threads.getThreadRecords(threadId, ["runs"])).runs);
  return source !== undefined && (yield* threads.restartContinuationPending(source));
});

let heldNotes:
  | {
      readonly startedAt: string;
      readonly notes: Map<ThreadId, string>;
      /** The work record's seat, which hears the record's pass whether or not it is pinned. */
      readonly seatId: ThreadId | undefined;
    }
  | undefined;

/** Each coordinator owed a note for this start, with its text as its crew read at that start. */
const owedNotes = (roster: Roster, seat: WorkRestart.SeatWake | undefined) =>
  roster.live.flatMap((coordinator) => {
    const text =
      coordinator.id === seat?.threadId
        ? asleep(roster, coordinator)
          ? undefined
          : (seat.text ?? undefined)
        : owedNote(roster, coordinator);
    return text === undefined ? [] : [{ id: coordinator.id, text }];
  });

const tellCoordinators = Effect.fn("CoordinatorRestartNote.tellCoordinators")(function* (
  roster: Roster,
  seat: WorkRestart.SeatWake | undefined,
) {
  const notes = new Map<ThreadId, string>();
  heldNotes = { startedAt: roster.startedAt, notes, seatId: seat?.threadId };
  for (const { id, text } of owedNotes(roster, seat)) {
    const resuming = yield* resumePending(id).pipe(Effect.orElseSucceed(() => false));
    if (resuming) notes.set(id, text);
    else yield* sendNote(roster.startedAt, id, text);
  }
});

/**
 * A restart ends a coordinator's session, so server start sends each one it owes a note. A note
 * that started first would make the orchestrator drop a pending restart continuation, so one T3
 * resumes holds its note, written here while its crew still read cancelled, for that turn. While
 * the work record's program is not up, nobody knows which thread is its seat, so every note waits.
 */
export const notifyCoordinators = Effect.fn("CoordinatorRestartNote.notifyCoordinators")(
  function* () {
    const roster = yield* loadRoster;
    if (!roster) return;
    const work = yield* Effect.serviceOption(WorkRestart.WorkRestart);
    if (Option.isNone(work)) return yield* tellCoordinators(roster, undefined);
    const services = yield* Effect.context<ThreadManagementService.ThreadManagementService>();
    yield* work.value.reconcile(({ seat, late }) =>
      Effect.gen(function* () {
        if (seat !== undefined && !roster.live.some((thread) => thread.id === seat.threadId)) {
          yield* Effect.logWarning("The work record's seat is not a live thread", seat);
        }
        if (!late) return yield* tellCoordinators(roster, seat);
        // Resumed turns have opened without their note by now, or are about to.
        yield* Effect.forEach(
          owedNotes(roster, seat),
          ({ id, text }) =>
            work.value.resumeSettled(id).pipe(Effect.andThen(sendNote(roster.startedAt, id, text))),
          { concurrency: "unbounded", discard: true },
        );
      }).pipe(Effect.provide(services)),
    );
  },
  // A missed note must not hold up startup.
  Effect.catchCauseIf(
    (cause) => !Cause.hasInterruptsOnly(cause),
    (cause) => Effect.logWarning("Failed to tell coordinators the server restarted", { cause }),
  ),
);

const heldNote = Effect.fn("CoordinatorRestartNote.heldNote")(function* (threadId: ThreadId) {
  const startedAt = DateTime.formatIso(
    yield* (yield* ThreadManagementService.ThreadManagementService).serverStartedAt,
  );
  const text = heldNotes?.startedAt === startedAt ? heldNotes.notes.get(threadId) : undefined;
  return { startedAt, text };
});

const hearsNote = (thread: { readonly id: ThreadId; readonly coordinator?: boolean | undefined }) =>
  thread.coordinator === true || thread.id === heldNotes?.seatId;

/** The note that opens a pinned coordinator's or the seat's resumed turn; undefined otherwise. */
export const resumedCoordinatorNote = Effect.fn("CoordinatorRestartNote.resumedCoordinatorNote")(
  function* (thread: { readonly id: ThreadId; readonly coordinator?: boolean | undefined }) {
    if (!hearsNote(thread)) return undefined;
    return (yield* heldNote(thread.id)).text;
  },
);

/** A pinned coordinator or the seat whose restart continuation declined still gets its note. */
export const notifyCoordinatorUnlessResumed = Effect.fn(
  "CoordinatorRestartNote.notifyCoordinatorUnlessResumed",
)(
  function* (threadId: ThreadId, resumeMessageId: MessageId) {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const { thread, messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [resumeMessageId],
    });
    if (!hearsNote(thread) || messages.some((message) => message.id === resumeMessageId)) return;
    const note = yield* heldNote(threadId);
    if (note.text !== undefined) yield* sendNote(note.startedAt, threadId, note.text);
  },
  (effect, threadId) => logNoteFailure(effect, threadId),
);
