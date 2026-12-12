import { WorkReadError, type WorkTaskDetail, type WorkView } from "@t3tools/contracts/work";
import type {
  WorkAttempt,
  WorkDueRequest,
  WorkNudge,
  WorkRestartRoster,
  WorkSeat,
} from "@t3tools/work-client/protocol";
import { listAttempts, restartRoster, seatAgent } from "@t3tools/work-engine/attempts";
import type { CommandMeta, WorkRefused } from "@t3tools/work-engine/commands";
import { DAY_STARTS_AT, scheduleDay } from "@t3tools/work-engine/day";
import { execute } from "@t3tools/work-engine/Engine";
import { showTask, type TaskDetail, workView } from "@t3tools/work-engine/queries";
import { nextLapse, nudgesOwed } from "@t3tools/work-engine/reports";
import { dueRequests, nextDue } from "@t3tools/work-engine/seat";
import type { CommandResult } from "@t3tools/work-engine/tasks";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as WorkStore from "./WorkStore.ts";

/**
 * The work record, open for as long as this program runs. Its rules live in
 * `@t3tools/work-engine`; this is only where it runs and who hears that it changed.
 */
export class WorkHost extends Context.Service<
  WorkHost,
  {
    /** Why the record cannot be opened; every call fails with the same reason. */
    readonly problem: string | null;
    /** Runs one command, stamped with who sent it. Its answer is on disk before it is given. */
    readonly execute: (
      command: unknown,
      meta: CommandMeta,
    ) => Effect.Effect<CommandResult, WorkRefused | WorkReadError>;
    readonly view: Effect.Effect<WorkView, WorkReadError>;
    readonly task: (slug: string) => Effect.Effect<WorkTaskDetail | null, WorkReadError>;
    readonly restartRoster: Effect.Effect<WorkRestartRoster, WorkReadError>;
    readonly seatAgent: Effect.Effect<WorkSeat | null, WorkReadError>;
    readonly dueRequests: Effect.Effect<ReadonlyArray<WorkDueRequest>, WorkReadError>;
    readonly listAttempts: Effect.Effect<ReadonlyArray<WorkAttempt>, WorkReadError>;
    readonly nudgesOwed: Effect.Effect<ReadonlyArray<WorkNudge>, WorkReadError>;
    /** Emits now and after each change. */
    readonly changes: Stream.Stream<number>;
  }
>()("@t3tools/work/WorkHost") {}

const readError = (cause: { readonly message: string }) =>
  new WorkReadError({ detail: cause.message });

/** The longest the timer sleeps, for a write it was not told of: a command wrote the file itself. */
const BACKSTOP = Duration.minutes(15);
/** How long after its start the program leaves T3 to say what its workers did meanwhile. */
const CATCH_UP = Duration.minutes(1);

/** Waits until the local clock next reaches `hour`. */
const untilHour = Effect.fnUntraced(function* (hour: number) {
  const now = DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal());
  const today = DateTime.setParts(DateTime.startOf(now, "day"), { hour });
  const next = DateTime.isGreaterThan(today, now) ? today : DateTime.add(today, { days: 1 });
  yield* Effect.sleep(DateTime.distance(now, next));
});

const detailOf = (task: TaskDetail): WorkTaskDetail => ({
  slug: task.slug,
  title: task.title,
  kind: task.kind,
  project: task.project,
  status: task.status,
  state: task.state,
  priority: task.priority,
  openedOn: task.openedOn,
  closedOn: task.closedOn,
  reasons: task.reasons,
  notes: task.notes,
  links: task.links,
  questions: task.decisions.map(({ state, question, askedAt, answer, answeredAt }) => ({
    state,
    question,
    askedAt,
    answer,
    answeredAt,
  })),
  ...(task.experiment === undefined ? {} : { experiment: task.experiment }),
  ...(task.review === undefined ? {} : { review: task.review }),
});

const make = Effect.fnUntraced(function* (options: { readonly stateDir: string }) {
  const opened = yield* WorkStore.open({ stateDir: options.stateDir, mode: "write" }).pipe(
    Effect.result,
  );
  if (Result.isFailure(opened)) {
    yield* Effect.logError("The work record could not be opened", opened.failure);
  }
  // A program that stays up can say why; one that exits is only started again by the launcher.
  const store: Effect.Effect<WorkStore.WorkStore, WorkReadError> = Result.isSuccess(opened)
    ? Effect.succeed(opened.success)
    : Effect.fail(readError(opened.failure));
  const startedMs = DateTime.toEpochMillis(yield* DateTime.now);
  const version = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(version, (current) => current + 1);

  const read = <A>(
    query: Effect.Effect<A, SqlError.SqlError, SqlClient.SqlClient | DateTime.CurrentTimeZone>,
  ) => store.pipe(Effect.flatMap((record) => record.run(query).pipe(Effect.mapError(readError))));

  const run: WorkHost["Service"]["execute"] = Effect.fn("WorkHost.execute")(
    function* (command, meta) {
      const record = yield* store;
      const result = yield* record
        .run(execute(command, meta))
        .pipe(Effect.catchTags({ SqlError: (error) => Effect.fail(readError(error)) }));
      if (result.replayed !== true) yield* changed;
      return result;
    },
  );

  const nightly = Effect.gen(function* () {
    const day = scheduleDay(DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal()));
    // Once a day: the request id makes a second run that day a replay, which skips the backup too.
    const checked = yield* run(
      { type: "record.check" },
      { door: "engine", actor: "nightly check", requestId: `nightly-check-${day}` },
    ).pipe(Effect.catchTags({ WorkRefused: (refused) => Effect.fail(readError(refused)) }));
    if (checked.replayed !== true) {
      const record = yield* store;
      yield* record.backup("nightly").pipe(Effect.mapError(readError));
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("The nightly work record check failed", cause)),
    Effect.withSpan("WorkHost.nightly"),
  );

  // Sleeps until the next due time or lapse and records that it came; every change sets it again.
  const timer = Effect.gen(function* () {
    const record = yield* store;
    for (;;) {
      const [due, lapse] = yield* record
        .run(Effect.all([nextDue(), nextLapse()]))
        .pipe(Effect.mapError(readError));
      const dueMs = due === null ? Number.POSITIVE_INFINITY : Date.parse(due.dueAt);
      const lapseMs =
        lapse === null
          ? Number.POSITIVE_INFINITY
          : Math.max(lapse.atMs, startedMs + Duration.toMillis(CATCH_UP));
      const waitMs = Math.min(dueMs, lapseMs) - DateTime.toEpochMillis(yield* DateTime.now);
      if (waitMs > 0) {
        yield* Effect.sleep(
          Number.isFinite(waitMs) ? Duration.min(Duration.millis(waitMs), BACKSTOP) : BACKSTOP,
        );
        continue;
      }
      const ran =
        due !== null && dueMs <= lapseMs
          ? yield* run(
              { type: "request.fall-due", id: due.id, dueAt: due.dueAt },
              { door: "engine", actor: "due timer", requestId: `due:${due.id}:${due.dueAt}` },
            )
          : yield* run(
              { type: "attempt.lapse", id: lapse!.id, since: lapse!.since },
              {
                door: "engine",
                actor: "lapse timer",
                requestId: `lapse:${lapse!.id}:${lapse!.since}`,
              },
            );
      // A repeat changed nothing, so the record no longer stands as the timer read it.
      if (ran.replayed === true) yield* Effect.sleep(BACKSTOP);
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("The work record's timer failed", cause).pipe(
        Effect.andThen(Effect.sleep(BACKSTOP)),
      ),
    ),
    Effect.forever,
    Effect.withSpan("WorkHost.timer"),
  );

  if (Result.isSuccess(opened)) {
    // As a day ends, so a review it left undone is found at once. At start-up too: a program that
    // was not running at the hour still gets its day's run.
    yield* nightly.pipe(
      Effect.andThen(untilHour(DAY_STARTS_AT).pipe(Effect.andThen(nightly), Effect.forever)),
      Effect.forkScoped,
    );
    // A wait that ends on a date turns its work ready with no command: repaint an open page.
    yield* untilHour(0).pipe(Effect.andThen(changed), Effect.forever, Effect.forkScoped);
    yield* SubscriptionRef.changes(version).pipe(
      Stream.switchMap(() => Stream.fromEffect(timer)),
      Stream.runDrain,
      Effect.forkScoped,
    );
  }

  return WorkHost.of({
    problem: Result.isFailure(opened) ? opened.failure.message : null,
    execute: run,
    view: read(workView()),
    task: Effect.fn("WorkHost.task")(function* (slug) {
      const task = yield* read(showTask(slug));
      return task === undefined ? null : detailOf(task);
    }),
    restartRoster: read(restartRoster()),
    seatAgent: read(seatAgent()).pipe(Effect.map((seat) => seat ?? null)),
    dueRequests: read(dueRequests()),
    listAttempts: read(listAttempts()),
    nudgesOwed: read(nudgesOwed()),
    changes: SubscriptionRef.changes(version),
  });
});

export const layer = (options: { readonly stateDir: string }) =>
  Layer.effect(WorkHost, make(options));
