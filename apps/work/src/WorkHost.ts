import { WorkReadError, type WorkView } from "@t3tools/contracts/work";
import type { CommandMeta, WorkRefused } from "@t3tools/work-engine/commands";
import { DAY_STARTS_AT, scheduleDay } from "@t3tools/work-engine/day";
import { execute } from "@t3tools/work-engine/Engine";
import { workView } from "@t3tools/work-engine/queries";
import { nextLapse } from "@t3tools/work-engine/reports";
import { nextDue } from "@t3tools/work-engine/seat";
import type { CommandResult } from "@t3tools/work-engine/tasks";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";

// Borrowed until T3's server stops hosting the record; then the file moves here.
import * as WorkStore from "../../server/src/work/WorkStore.ts";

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
    /** Emits now and after each change. */
    readonly changes: Stream.Stream<number>;
  }
>()("@t3tools/work/WorkHost") {}

const readError = (cause: { readonly message: string }) =>
  new WorkReadError({ detail: cause.message });

/** The longest the timer sleeps, for a write it was not told of, such as an older T3's. */
const BACKSTOP = Duration.minutes(15);

/** Waits until the local clock next reaches `hour`. */
const untilHour = Effect.fnUntraced(function* (hour: number) {
  const now = DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal());
  const today = DateTime.setParts(DateTime.startOf(now, "day"), { hour });
  const next = DateTime.isGreaterThan(today, now) ? today : DateTime.add(today, { days: 1 });
  yield* Effect.sleep(DateTime.distance(now, next));
});

const open = Effect.fn("WorkHost.open")(function* (stateDir: string) {
  const store = yield* WorkStore.open({ stateDir, mode: "write" });
  yield* store.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Without these an answered write outlives this program but not a sudden stop of the Mac.
      yield* sql`PRAGMA synchronous = FULL`;
      yield* sql`PRAGMA fullfsync = ON`;
    }),
  );
  return store;
});

const make = Effect.fnUntraced(function* (options: { readonly stateDir: string }) {
  const opened = yield* open(options.stateDir).pipe(Effect.result);
  if (Result.isFailure(opened)) {
    yield* Effect.logError("The work record could not be opened", opened.failure);
  }
  // A program that stays up can say why; one that exits is only started again by the launcher.
  const store: Effect.Effect<WorkStore.WorkStore, WorkReadError> = Result.isSuccess(opened)
    ? Effect.succeed(opened.success)
    : Effect.fail(readError(opened.failure));
  const version = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(version, (current) => current + 1);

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
      const lapseMs = lapse === null ? Number.POSITIVE_INFINITY : lapse.atMs;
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
    view: store.pipe(
      Effect.flatMap((record) => record.run(workView()).pipe(Effect.mapError(readError))),
    ),
    changes: SubscriptionRef.changes(version),
  });
});

export const layer = (options: { readonly stateDir: string }) =>
  Layer.effect(WorkHost, make(options));
