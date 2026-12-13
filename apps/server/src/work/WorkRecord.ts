import {
  type WorkPageData,
  WorkReadError,
  type WorkTaskDetail,
  type WorkView,
} from "@t3tools/contracts";
import {
  WORK_COMMAND_FILE,
  WORK_DB_FILE,
  WORK_SOCKET_FILE,
  type WorkAttempt,
  type WorkDueRequest,
  type WorkNudge,
  type WorkRestartRoster,
  type WorkSeat,
} from "@t3tools/work-client/protocol";
import * as WorkClient from "@t3tools/work-client/WorkClient";
import type { CommandMeta, WorkRefused } from "@t3tools/work-engine/commands";
import type { CommandResult } from "@t3tools/work-engine/tasks";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";

// A script that sends many commands at once should repaint the page once, not once per command.
const VIEW_SETTLE = Duration.millis(400);
// An update of the program takes a fifth of a second. Only a longer absence is worth a word.
const PATIENCE = Duration.seconds(2);
const SOON = Duration.millis(100);

/**
 * Fork: T3's way to the work record, the one record of work. The record is held by a program of
 * its own (`apps/work`), which restarts when it likes: a call waits a moment for it, and an open
 * page finds it again. See fork/README.md, "Work record".
 */
export class WorkRecord extends Context.Service<
  WorkRecord,
  {
    /** Runs one command. Repeating it under the same request id is safe, and is what this does. */
    readonly execute: (
      command: unknown,
      meta: CommandMeta,
    ) => Effect.Effect<CommandResult, WorkRefused | WorkReadError>;
    readonly view: Effect.Effect<WorkView, WorkReadError>;
    /** Null when no task has that name. */
    readonly task: (slug: string) => Effect.Effect<WorkTaskDetail | null, WorkReadError>;
    readonly restartRoster: Effect.Effect<WorkRestartRoster, WorkReadError>;
    /** Null while no coordinator is registered. */
    readonly seatAgent: Effect.Effect<WorkSeat | null, WorkReadError>;
    /** The open requests whose time has come. */
    readonly dueRequests: Effect.Effect<ReadonlyArray<WorkDueRequest>, WorkReadError>;
    /** Every open attempt, oldest first. */
    readonly listAttempts: Effect.Effect<ReadonlyArray<WorkAttempt>, WorkReadError>;
    readonly nudgesOwed: Effect.Effect<ReadonlyArray<WorkNudge>, WorkReadError>;
    /**
     * Emits once the program answers, then after each change and each time the program comes
     * back; it never ends. Changes that come faster than they are taken become one.
     */
    readonly changes: Stream.Stream<number>;
    /** Whether a program is installed to keep this T3's record, whether or not it answers. */
    readonly installed: Effect.Effect<boolean>;
    /**
     * Whether the program answers, if only to say what is wrong. `late`: it is installed and does
     * not answer yet, as when the Mac has just started. `absent`: this T3 has no record, or no
     * program installed to keep it.
     */
    readonly presence: Effect.Effect<"here" | "late" | "absent">;
    /** Waits until the program answers; false when it did not within `atMost`. */
    readonly awaitProgram: (atMost: Duration.Input) => Effect.Effect<boolean>;
    /** The Work page now, then again after the record changes or its program goes or returns. */
    readonly pageChanges: Stream.Stream<WorkPageData>;
  }
>()("t3/work/WorkRecord") {}

const readError = (cause: { readonly message: string }) =>
  new WorkReadError({ detail: cause.message });

const isAway = Schema.is(WorkClient.WorkProgramAway);
/** Nothing answers the connection: the program is stopped, restarting or not installed. */
const isGone = (error: unknown) => isAway(error) && !error.silent;
const isUnreachable = Schema.is(
  Schema.Union([WorkClient.WorkProgramAway, WorkClient.WorkProtocolMismatch]),
);

const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
  const socketPath = path.join(stateDir, WORK_SOCKET_FILE);

  // An uninstall leaves the record, and a development T3 shares a home but not the record.
  const installed = Effect.forEach(
    [path.join(stateDir, WORK_DB_FILE), path.join(baseDir, WORK_COMMAND_FILE)],
    (file) => fs.exists(file),
  ).pipe(
    Effect.map((found) => found.every(Boolean)),
    Effect.orElseSucceed(() => false),
  );
  const retryPatiently = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.retry(effect, {
      while: isGone,
      schedule: Schedule.spaced(SOON).pipe(Schedule.upTo({ duration: PATIENCE })),
    });
  // An installed program may be restarting; nothing waits where none is installed.
  const patiently = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchIf(isGone, (error) =>
        Effect.flatMap(installed, (expected) =>
          expected ? retryPatiently(effect) : Effect.fail(error),
        ),
      ),
    );
  const ask = <A, E>(use: Parameters<typeof WorkClient.call<A, E>>[1]) =>
    patiently(WorkClient.call(socketPath, use)).pipe(
      Effect.catchIf(isUnreachable, (error) => Effect.fail(readError(error))),
    );

  const answers = WorkClient.call(socketPath, () => Effect.void).pipe(
    Effect.catchTags({ WorkProtocolMismatch: () => Effect.void }),
  );
  const presence = Effect.gen(function* () {
    const expected = yield* installed;
    return yield* (expected ? retryPatiently(answers) : answers).pipe(
      Effect.match({
        onSuccess: () => "here" as const,
        onFailure: () => (expected ? ("late" as const) : ("absent" as const)),
      }),
    );
  }).pipe(Effect.withSpan("WorkRecord.presence"));

  // One connection hears of every change, for the watchers and any open page, and is made again
  // each time the program goes. `heard` grows at each change and each time it is back.
  const link = yield* SubscriptionRef.make<{
    readonly heard: number;
    readonly problem: WorkPageData["problem"];
  }>({ heard: 0, problem: null });
  yield* Effect.gen(function* () {
    let lostAt: number | undefined = yield* Clock.currentTimeMillis;
    for (;;) {
      const error = yield* WorkClient.call(socketPath, (client) =>
        client.changes().pipe(
          Stream.runForEach(() => {
            lostAt = undefined;
            return SubscriptionRef.update(link, ({ heard }) => ({
              heard: heard + 1,
              problem: null,
            }));
          }),
        ),
      ).pipe(
        Effect.andThen(Effect.fail(new WorkClient.WorkProgramAway({ silent: false }))),
        Effect.flip,
      );
      const now = yield* Clock.currentTimeMillis;
      lostAt ??= now;
      const waited = now - lostAt >= Duration.toMillis(PATIENCE);
      const problem = { away: isGone(error), detail: error.message };
      const { heard, problem: said } = yield* SubscriptionRef.get(link);
      if ((waited || !problem.away) && said?.detail !== problem.detail) {
        yield* SubscriptionRef.set(link, { heard, problem });
      }
      yield* Effect.sleep(!waited ? SOON : (yield* installed) ? "1 second" : "10 seconds");
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("The work record's change link failed; it starts again.", {
            cause,
          }).pipe(Effect.andThen(Effect.sleep("1 second"))),
    ),
    Effect.forever,
    // It tries for ever where no program is installed, and no trace should grow by that.
    Effect.withTracerEnabled(false),
    Effect.forkScoped,
  );

  const changes = SubscriptionRef.changes(link).pipe(
    Stream.map(({ heard }) => heard),
    Stream.filter((heard) => heard > 0),
    Stream.changes,
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
  );

  const view = patiently(WorkClient.call(socketPath, (client) => client.view()));
  const pageChanges = Stream.suspend(() => {
    let last: WorkView | null = null;
    return SubscriptionRef.changes(link).pipe(
      Stream.filter(({ heard, problem }) => heard > 0 || problem !== null),
      Stream.debounce(VIEW_SETTLE),
      Stream.mapEffect(({ problem }) =>
        problem !== null
          ? Effect.succeed({ view: last, problem })
          : view.pipe(
              Effect.map((fresh) => ({ view: (last = fresh), problem: null })),
              Effect.catch((error) =>
                Effect.succeed({
                  view: last,
                  problem: { away: isGone(error), detail: error.message },
                }),
              ),
            ),
      ),
    );
  });

  return WorkRecord.of({
    execute: Effect.fn("WorkRecord.execute")((command, meta) =>
      ask((client) => client.execute({ command, ...meta })),
    ),
    view: ask((client) => client.view()).pipe(Effect.withSpan("WorkRecord.view")),
    task: Effect.fn("WorkRecord.task")((slug) => ask((client) => client.task({ slug }))),
    restartRoster: ask((client) => client.restartRoster()).pipe(
      Effect.withSpan("WorkRecord.restartRoster"),
    ),
    seatAgent: ask((client) => client.seatAgent()).pipe(Effect.withSpan("WorkRecord.seatAgent")),
    dueRequests: ask((client) => client.dueRequests()).pipe(
      Effect.withSpan("WorkRecord.dueRequests"),
    ),
    listAttempts: ask((client) => client.listAttempts()).pipe(
      Effect.withSpan("WorkRecord.listAttempts"),
    ),
    nudgesOwed: ask((client) => client.nudgesOwed()).pipe(Effect.withSpan("WorkRecord.nudgesOwed")),
    changes,
    installed,
    presence,
    awaitProgram: Effect.fn("WorkRecord.awaitProgram")((atMost) =>
      answers.pipe(
        Effect.retry(Schedule.spaced("1 second")),
        Effect.timeoutOption(atMost),
        Effect.match({ onSuccess: Option.isSome, onFailure: () => false }),
      ),
    ),
    pageChanges,
  });
});

export const layer = Layer.effect(WorkRecord, make);
