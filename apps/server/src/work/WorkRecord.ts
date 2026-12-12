import { WorkReadError, type WorkView } from "@t3tools/contracts";
import type { CommandMeta, WorkRefused } from "@t3tools/work-engine/commands";
import { DAY_STARTS_AT, scheduleDay } from "@t3tools/work-engine/day";
import { execute } from "@t3tools/work-engine/Engine";
import { workView } from "@t3tools/work-engine/queries";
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

import * as ServerConfig from "../config.ts";
import * as WorkStore from "./WorkStore.ts";

// A script that sends many commands at once should repaint the page once, not once per command.
const VIEW_SETTLE = Duration.millis(400);

/**
 * Fork: the work record, the one record of work, hosted here in its own database file
 * (`work.sqlite`). Its rules live in `@t3tools/work-engine`; this is only where it runs and how
 * the server's doors reach it. See fork/README.md, "Work record".
 */
export class WorkRecord extends Context.Service<
  WorkRecord,
  {
    /** Runs one command, stamped with who the host saw sending it. */
    readonly execute: (
      command: unknown,
      meta: CommandMeta,
    ) => Effect.Effect<CommandResult, WorkRefused | WorkReadError>;
    /** Runs a read from the engine's closed list. */
    readonly read: <A>(
      query: Effect.Effect<A, SqlError.SqlError, SqlClient.SqlClient | DateTime.CurrentTimeZone>,
    ) => Effect.Effect<A, WorkReadError>;
    /** The Work page's data now, then again after the record changes. */
    readonly viewChanges: Stream.Stream<WorkView, WorkReadError>;
    /** Emits now and after each change. */
    readonly changes: Stream.Stream<number>;
    /** Runs the checker and backs the record up, once a day however often it is called. */
    readonly nightly: Effect.Effect<void, WorkReadError>;
  }
>()("t3/work/WorkRecord") {}

const readError = (cause: { readonly message: string }) =>
  new WorkReadError({ detail: cause.message });

/** Waits until the local clock next reaches `hour`. */
const untilHour = Effect.fnUntraced(function* (hour: number) {
  const now = DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal());
  const today = DateTime.setParts(DateTime.startOf(now, "day"), { hour });
  const next = DateTime.isGreaterThan(today, now) ? today : DateTime.add(today, { days: 1 });
  yield* Effect.sleep(DateTime.distance(now, next));
});

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const opened = yield* WorkStore.open({ stateDir, mode: "serve" }).pipe(Effect.result);
  if (Result.isFailure(opened)) {
    yield* Effect.logError("The work record could not be opened", opened.failure);
  }
  // T3 Code does not depend on the record: it runs without it, and every door says why.
  const store: Effect.Effect<WorkStore.WorkStore, WorkReadError> = Result.isSuccess(opened)
    ? Effect.succeed(opened.success)
    : Effect.fail(readError(opened.failure));
  const version = yield* SubscriptionRef.make(0);
  const changed = SubscriptionRef.update(version, (current) => current + 1);

  const read: WorkRecord["Service"]["read"] = (query) =>
    store.pipe(Effect.flatMap((record) => record.run(query).pipe(Effect.mapError(readError))));

  const run: WorkRecord["Service"]["execute"] = Effect.fn("WorkRecord.execute")(
    function* (command, meta) {
      const record = yield* store;
      const result = yield* record
        .run(execute(command, meta))
        .pipe(Effect.catchTags({ SqlError: (error) => Effect.fail(readError(error)) }));
      yield* changed;
      return result;
    },
  );

  const nightly: WorkRecord["Service"]["nightly"] = Effect.gen(function* () {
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
  }).pipe(Effect.withSpan("WorkRecord.nightly"));
  const nightlyLogged = nightly.pipe(
    Effect.catchCause((cause) => Effect.logWarning("The nightly work record check failed", cause)),
  );

  if (Result.isSuccess(opened)) {
    // As a day ends, so a review it left undone is found at once. At start-up too: a server that
    // was not running at the hour still gets its day's run.
    yield* nightlyLogged.pipe(
      Effect.andThen(untilHour(DAY_STARTS_AT).pipe(Effect.andThen(nightlyLogged), Effect.forever)),
      Effect.forkScoped,
    );
    // A wait that ends on a date turns its work ready with no command: repaint an open page.
    yield* untilHour(0).pipe(Effect.andThen(changed), Effect.forever, Effect.forkScoped);
  }

  return WorkRecord.of({
    execute: run,
    read,
    viewChanges: SubscriptionRef.changes(version).pipe(
      Stream.debounce(VIEW_SETTLE),
      Stream.mapEffect(() => read(workView())),
    ),
    changes: SubscriptionRef.changes(version),
    nightly,
  });
});

export const layer = Layer.effect(WorkRecord, make);
