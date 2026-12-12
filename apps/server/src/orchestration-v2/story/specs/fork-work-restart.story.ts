import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  CommandId,
  type OrchestrationV2ThreadProjection,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { listRestarts, seatAgent } from "@t3tools/work-engine/attempts";
import type { WorkCommand } from "@t3tools/work-engine/commands";
import type { SeatWakes } from "@t3tools/work-engine/model";
import { listRequests } from "@t3tools/work-engine/queries";
import { attemptHolds, nextLapse } from "@t3tools/work-engine/reports";
import { seatDigest } from "@t3tools/work-engine/seat";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as WorkAttempts from "../../../work/WorkAttempts.ts";
import * as WorkAttemptsLive from "../../../work/WorkAttemptsLive.ts";
import * as WorkRecord from "../../../work/WorkRecord.ts";
import { hostRecord } from "../../../work/WorkRecord.testkit.ts";
import * as WorkRestart from "../../../work/WorkRestart.ts";
import * as WorkRestartLive from "../../../work/WorkRestartLive.ts";
import * as WorkSeatLive from "../../../work/WorkSeatLive.ts";
import * as WorkStore from "../../../work/WorkStore.ts";
import { notifyCoordinators } from "../../CoordinatorRestartNote.ts";
import * as Orchestrator from "../../Orchestrator.ts";
import * as ProviderRuntimeRecoveryService from "../../ProviderRuntimeRecoveryService.ts";
import * as ThreadManagementService from "../../ThreadManagementService.ts";
import type { ActError, ActServices } from "../Step.ts";
import { Provider, Story, Thread } from "../Story.ts";

const config = ServerConfig.layerTest(process.cwd(), { prefix: "t3-work-restart-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

/** A record a newer T3 Code wrote, which this one refuses to read. */
const newerRecord = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  yield* (yield* FileSystem.FileSystem).makeDirectory(stateDir, { recursive: true });
  const sql = Context.get(
    yield* Layer.build(
      NodeSqliteClient.layer({ filename: path.join(stateDir, WorkStore.WORK_DB_FILE) }),
    ),
    SqlClient.SqlClient,
  );
  yield* sql`CREATE TABLE work_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT`;
  yield* sql`INSERT INTO work_migrations VALUES (99, 'Future', '2030-01-01T00:00:00Z')`;
}).pipe(Effect.scoped);

/**
 * The record as the server hosts it, on a temporary file, and the server starts that run its
 * restart pass. A story is one server process, so a later start is the same threads and record
 * under a later start time.
 */
const host = Effect.fn("WorkRestartStory.host")(function* (options: { unreadable?: boolean } = {}) {
  if (options.unreadable === true) yield* newerRecord;
  const record = yield* hostRecord;
  const scope = yield* Effect.scope;
  let pass: WorkRestart.WorkRestart["Service"] | undefined;
  let seq = 0;

  const cli = (command: WorkCommand) =>
    record.execute(command, { door: "cli", actor: "test", requestId: `test-${++seq}` });
  /** A ship whose worker is in `threadId`, adopted as FirstMate does at switch-on. */
  const worker = (slug: string, threadId: ThreadId) =>
    cli({ type: "task.add", slug, title: slug, kind: "ship" }).pipe(
      Effect.andThen(cli({ type: "attempt.adopt", slug, threadId })),
    );
  const seat = (threadId: ThreadId, wakes?: SeatWakes) =>
    cli({
      type: "agent.register",
      id: "firstmate",
      kind: "coordinator",
      threadId,
      ...(wakes === undefined ? {} : { wakes }),
    });
  /** The seat watcher, which the server starts once start-up is done. */
  const seatWatcher = WorkSeatLive.watch.pipe(
    Effect.provideService(WorkRecord.WorkRecord, record),
    Effect.forkIn(scope),
  );
  const watchSeat = Story.act("the seat watcher starts", seatWatcher);
  /** Waits for the record to name the seat's conversation as T3's runs have it, then counts it. */
  const conversation = (generation: number) =>
    Story.act(
      `the record counts the seat's conversation as number ${generation}`,
      Effect.gen(function* () {
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const caughtUp = record
          .read(seatAgent())
          .pipe(
            Effect.flatMap((current) =>
              current === undefined
                ? Effect.succeed(Option.none<number>())
                : threads
                    .getThreadRecords(ThreadId.make(current.threadId), ["runs"])
                    .pipe(
                      Effect.map(({ runs }) =>
                        WorkSeatLive.sessionRun(runs)?.id === current.sessionRun
                          ? Option.some(current.generation)
                          : Option.none(),
                      ),
                    ),
            ),
          );
        const counted = yield* record.changes.pipe(
          Stream.mapEffect(() => caughtUp),
          Stream.filter(Option.isSome),
          Stream.map((counted) => counted.value),
          Stream.runHead,
          Effect.orDie,
        );
        assert.deepStrictEqual(counted, Option.some(generation));
      }),
    );
  /** Does what the record's own timer does as a due time passes. */
  const fallDue = (id: number, dueAt: string) =>
    record
      .execute(
        { type: "request.fall-due", id, dueAt },
        { door: "engine", actor: "due timer", requestId: `due:${id}:${dueAt}` },
      )
      .pipe(Effect.orDie);
  const digest = record.read(seatDigest()).pipe(Effect.orDie);
  /** The worker watcher, which the server starts once start-up is done. */
  const watchWorkers = Story.act(
    "the worker watcher starts",
    WorkAttemptsLive.watch.pipe(
      Effect.provideService(WorkRecord.WorkRecord, record),
      Effect.forkIn(scope),
    ),
  );
  const workers = Context.get(
    yield* Layer.build(
      WorkAttempts.layer.pipe(Layer.provide(Layer.succeed(WorkRecord.WorkRecord, record))),
    ),
    WorkAttempts.WorkAttempts,
  );
  /** A worker's report, as the tool's handler sends it for the calling thread. */
  const report = (threadId: ThreadId, fields: WorkAttempts.WorkReport) =>
    workers.report(threadId, fields).pipe(Effect.orDie);
  /** Waits until the record finds the attempt held as `expected`, "<holder> <reason>". */
  const held = (attempt: string, expected: string) =>
    Story.act(
      `the record finds ${attempt} held: ${expected}`,
      Effect.gen(function* () {
        const found = yield* record.changes.pipe(
          Stream.mapEffect(() => record.read(attemptHolds())),
          Stream.map((holds) => {
            const hold = holds.find((row) => row.id === attempt)?.hold;
            return hold === undefined ? "" : `${hold.holder} ${hold.reason}`;
          }),
          Stream.filter((text) => text === expected),
          Stream.runHead,
          Effect.orDie,
        );
        assert.deepStrictEqual(found, Option.some(expected));
      }),
    );
  /** Does what the record's own timer does when the first lapse comes. */
  const lapse = Effect.gen(function* () {
    const next = yield* record.read(nextLapse()).pipe(Effect.orDie);
    assert.isNotNull(next);
    assert.isAtMost(next!.atMs, yield* Clock.currentTimeMillis);
    return yield* record
      .execute(
        { type: "attempt.lapse", id: next!.id, since: next!.since },
        {
          door: "engine",
          actor: "lapse timer",
          requestId: `lapse:${next!.id}:${next!.since}`,
        },
      )
      .pipe(Effect.orDie);
  });
  const nextLapseAt = record.read(nextLapse()).pipe(Effect.orDie);

  /** Startup as server.ts orders it, up to the effect worker: recovery, then the pass and the notes. */
  const boot = Effect.fn("WorkRestartStory.boot")(function* (at?: string) {
    yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).reconcile(
      "startup",
    );
    yield* (yield* Orchestrator.OrchestratorV2).recoverDelegatedTasks;
    const live = yield* ThreadManagementService.ThreadManagementService;
    const threads =
      at === undefined
        ? live
        : ThreadManagementService.ThreadManagementService.of({
            ...live,
            serverStartedAt: Effect.succeed(DateTime.makeUnsafe(at)),
          });
    const restart = yield* Layer.buildWithScope(
      WorkRestartLive.layer.pipe(
        Layer.provide(Layer.succeed(WorkRecord.WorkRecord, record)),
        Layer.provide(Layer.succeed(ThreadManagementService.ThreadManagementService, threads)),
      ),
      scope,
    );
    pass = Context.get(restart, WorkRestart.WorkRestart);
    yield* notifyCoordinators().pipe(
      Effect.provideService(WorkRestart.WorkRestart, pass),
      Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
      Effect.orDie,
    );
  });
  /** A start; `before` runs after the notes, ahead of what the effect worker then runs. */
  const start = (
    at?: string,
    before: Effect.Effect<unknown, ActError, ActServices> = Effect.void,
  ) =>
    Story.act(
      at === undefined ? "the server starts" : `the server starts again at ${at}`,
      Effect.andThen(boot(at), before),
    );
  /** Waits for what the pass decides once T3's continuations settle. */
  const passDone = Story.act(
    "the pass decides the continued turns",
    Effect.suspend(() => pass?.settled ?? Effect.void),
  );
  /** What the newest start recorded, one line per attempt. */
  const recorded = (check: (items: ReadonlyArray<string>) => void) =>
    Story.act(
      "read what the record says of the start",
      record.read(listRestarts()).pipe(
        Effect.map((starts) =>
          check(
            (starts[0]?.items ?? []).map((item) =>
              item.detail === undefined
                ? `${item.attempt} ${item.action}`
                : `${item.attempt} ${item.action}: ${item.detail}`,
            ),
          ),
        ),
        Effect.orDie,
      ),
    );
  const openRequests = record
    .read(listRequests({ open: true }))
    .pipe(Effect.map((requests) => requests.map((request) => request.key)));
  return {
    cli,
    worker,
    seat,
    seatWatcher,
    watchSeat,
    conversation,
    fallDue,
    digest,
    watchWorkers,
    report,
    held,
    lapse,
    nextLapseAt,
    boot,
    start,
    passDone,
    recorded,
    openRequests,
  };
});

/** A seat in no thread of the story, for stories about workers alone. */
const seatElsewhere = Thread.ref("seat-elsewhere");

const pin = (threadId: ThreadId) =>
  Story.act(
    "pin the coordinator",
    Effect.gen(function* () {
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(`command:pin:${threadId}`),
        threadId,
        coordinator: true,
      });
    }),
  );

const shutDownUnprepared = Story.act(
  "the server shuts down without queueing resumes",
  Effect.gen(function* () {
    yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).reconcile(
      "shutdown",
    );
  }),
);

const messages = (projection: OrchestrationV2ThreadProjection) =>
  projection.messages.map((message) => message.id);
const textOf = (projection: OrchestrationV2ThreadProjection, prefix: string) =>
  projection.messages.find((message) => message.id.startsWith(prefix))?.text ?? "";

/** Runs `trigger`, then waits for T3 to give `threadId` a message whose id starts with `prefix`. */
const heard = (
  label: string,
  threadId: ThreadId,
  prefix: string,
  trigger: Effect.Effect<unknown, never, ActServices>,
) =>
  Story.act(
    label,
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const after = yield* orchestrator.getThreadEventSequence(threadId);
      yield* trigger;
      yield* orchestrator.streamDomainEventsFrom(after).pipe(
        Stream.filter(
          (event) =>
            event.threadId === threadId &&
            event.type === "message.updated" &&
            event.payload.id.startsWith(prefix),
        ),
        Stream.runHead,
      );
    }),
  );

/** The provider lets go of a thread that was archived or deleted. */
const unloads = (threadId: ThreadId) => [
  Story.call(Provider.unloadThread, { threadId }),
  Story.succeed(Provider.unloadThread),
];

const idleTurn = (threadId: ThreadId) => [
  ...Story.runningTurn(threadId, "start the session"),
  Story.emit(Provider.turnCompleted(threadId)),
];

describe("Fork: the work record at a server start", () => {
  const story = Story.make({ name: "fork-work-restart", continueThreadsAfterServerUpdate: true });
  const offStory = Story.make({
    name: "fork-work-restart-off",
    continueThreadsAfterServerUpdate: false,
  });

  it.effect("a worker's cut turn T3 continues is recorded as resumed, with no nudge", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-resumed");
      const { worker, seat, start, passDone, recorded } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-resumed", t);
      yield* story(
        Story.runningTurn(t, "refactor parser"),
        start(),
        Story.turnStarts(t),
        passDone,
        recorded((items) =>
          assert.deepStrictEqual(items, ["w-resumed#1 resuming", "w-resumed#1 resumed"]),
        ),
        Story.emit(Provider.turnCompleted(t)),
        Story.projection(t, (p) =>
          assert.isFalse(messages(p).some((id) => id.startsWith("message:work-nudge:"))),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a cut turn nothing continues gets one nudge, and only one", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-nudged");
      const { worker, seat, start, passDone, recorded, openRequests } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-nudged", t);
      yield* story(
        Story.runningTurn(t, "refactor parser"),
        shutDownUnprepared,
        // A start that stopped before its pass ran leaves the cut turn for the next one.
        Story.reconcile("startup"),
        start("1970-01-01T01:00:00.000Z"),
        recorded((items) => assert.deepStrictEqual(items, ["w-nudged#1 nudged"])),
        Story.turnStarts(
          t,
          /T3 Code restarted at 1970-01-01T01:00:00\.000Z and cut your last turn/,
        ),
        // A crash cuts the nudge's turn, and T3 continues that like any other.
        start("1970-01-01T02:00:00.000Z"),
        Story.turnStarts(t),
        passDone,
        recorded((items) =>
          assert.deepStrictEqual(items, ["w-nudged#1 resuming", "w-nudged#1 resumed"]),
        ),
        Story.emit(Provider.turnCompleted(t)),
        Story.runs(t, ["cancelled", "cancelled", "completed"]),
        Story.projection(t, (p) =>
          assert.lengthOf(
            messages(p).filter((id) => id.startsWith("message:work-nudge:")),
            1,
          ),
        ),
      );
      assert.deepStrictEqual(yield* openRequests, []);
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a nudge the server stopped before it started is sent again at the next start", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-nudge-dropped");
      const { worker, seat, boot, start, recorded } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-dropped", t);
      yield* story(
        Story.runningTurn(t, "refactor parser"),
        shutDownUnprepared,
        // The server dies right after the pass queued its nudge, and starts again.
        start("1970-01-01T01:00:00.000Z", boot("1970-01-01T02:00:00.000Z")),
        Story.turnStarts(t, /T3 Code restarted at 1970-01-01T02:00:00\.000Z/),
        recorded((items) => assert.deepStrictEqual(items, ["w-dropped#1 nudged"])),
        Story.emit(Provider.turnCompleted(t)),
        Story.runs(t, ["cancelled", "cancelled", "completed"]),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a cut turn T3 holds is left alone", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-held");
      const { worker, seat, start, recorded } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-held", t);
      yield* offStory(
        Story.runningTurn(t, "refactor parser"),
        start(),
        recorded((items) =>
          assert.deepStrictEqual(items, [
            "w-held#1 held: this project's threads are not continued after a restart",
          ]),
        ),
        Story.runs(t, ["cancelled"]),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a worker cut while it waits on an approval is held as waiting on an answer", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-approval");
      const { worker, seat, start, recorded } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-approval", t);
      yield* story(
        Story.runningTurn(t, "run the migration"),
        Story.emit(Provider.approvalRequest(t, { id: "approval-cut" })),
        // The stop closes the approval before the pass looks.
        start(),
        recorded((items) =>
          assert.deepStrictEqual(items, ["w-approval#1 held: waiting on an answer"]),
        ),
        Story.runs(t, ["cancelled"]),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("an archived, deleted, missing or unlaunched worker is reported, not nudged", () =>
    Effect.gen(function* () {
      const archived = Thread.ref("worker-archived");
      const deleted = Thread.ref("worker-deleted");
      const { cli, worker, seat, start, recorded, openRequests } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-archived", archived);
      yield* worker("w-deleted", deleted);
      yield* worker("w-gone", Thread.ref("worker-gone"));
      yield* cli({ type: "task.add", slug: "w-unbound", title: "w-unbound", kind: "ship" });
      yield* cli({ type: "attempt.open", slug: "w-unbound" });
      yield* story(
        idleTurn(archived),
        idleTurn(deleted),
        Story.when(Thread.archive(archived), Thread.delete(deleted)),
        unloads(archived),
        unloads(deleted),
        start(),
        recorded((items) =>
          assert.deepStrictEqual(items, [
            "w-archived#1 archived",
            "w-deleted#1 lost: its thread is gone",
            "w-gone#1 lost: its thread is gone",
            "w-unbound#1 unbound",
          ]),
        ),
      );
      assert.sameMembers(yield* openRequests, ["w-deleted#1", "w-gone#1"]);
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("the seat's resumed turn opens with what the pass found", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-resumed");
      const t = Thread.ref("worker-of-seat");
      const lost = Thread.ref("worker-lost");
      const { worker, seat, start, passDone } = yield* host();
      yield* seat(s);
      yield* worker("w-continued", t);
      yield* worker("w-lost", lost);
      yield* story(
        idleTurn(lost),
        Story.when(Thread.delete(lost)),
        unloads(lost),
        Story.runningTurn(s, "run the fleet"),
        Story.runningTurn(t, "refactor parser"),
        start(),
        Story.turnStarts(s),
        Story.turnStarts(t),
        passDone,
        Story.projection(s, (p) => {
          const text = textOf(p, "message:restart-continuation:");
          assert.isTrue(text.startsWith("The T3 server restarted at 1970-01-01T00:00:00.000Z.\n"));
          assert.include(text, "The work record checked its 2 open attempts.");
          assert.include(text, "- T3 is continuing the cut turns of: w-continued#1.");
          assert.include(text, "Needs you:\n- w-lost#1 is lost: its thread is gone.");
          assert.notInclude(text, "session-start steps");
          assert.isFalse(messages(p).some((id) => id.startsWith("message:restart-note:")));
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a worker found lost after the seat's wake reaches the seat as one line", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-told");
      const t = Thread.ref("worker-deleted-late");
      const { worker, seat, start, passDone, openRequests } = yield* host();
      yield* seat(s);
      yield* worker("w-late", t);
      yield* story(
        idleTurn(s),
        Story.runningTurn(t, "refactor parser"),
        // Deleted after the seat's wake went out, while T3 was about to continue it.
        start(
          undefined,
          Effect.gen(function* () {
            yield* (yield* Orchestrator.OrchestratorV2).dispatch({
              type: "thread.delete",
              commandId: CommandId.make("command:delete-late"),
              threadId: t,
            });
          }),
        ),
        Story.turnStarts(s, /T3 is continuing the cut turns of: w-late#1\./),
        passDone,
        Story.projection(s, (p) =>
          assert.include(
            textOf(p, "message:work-lost:"),
            "w-late#1 is lost: its thread was deleted.",
          ),
        ),
      );
      assert.deepStrictEqual(yield* openRequests, ["w-late#1"]);
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("with no seat the pass is off, and the pinned coordinator gets today's note", () =>
    Effect.gen(function* () {
      const c = Thread.ref("pinned-no-seat");
      const t = Thread.ref("worker-no-seat");
      const { worker, start, recorded } = yield* host();
      yield* worker("w-no-seat", t);
      yield* story(
        idleTurn(c),
        pin(c),
        Story.runningTurn(t, "refactor parser"),
        shutDownUnprepared,
        start(),
        Story.turnStarts(c, /Run your session-start steps again/),
        recorded((items) => assert.deepStrictEqual(items, [])),
        Story.runs(t, ["cancelled"]),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a turn restarts keep cutting is reported lost once T3 stops continuing it", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-crash-loop");
      const { worker, seat, start, passDone, recorded, openRequests } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-looping", t);
      // Further apart than T3's loop window: T3 counts the crashes, not the minutes.
      const crash = (at: string) => [Story.advance("3 minutes"), start(at)];
      const continued = [...Story.turnStarts(t), passDone];
      yield* story(
        Story.runningTurn(t, "refactor parser"),
        start(),
        ...continued,
        ...crash("1970-01-01T01:00:00.000Z"),
        ...continued,
        ...crash("1970-01-01T02:00:00.000Z"),
        ...continued,
        ...crash("1970-01-01T03:00:00.000Z"),
        passDone,
        recorded((items) =>
          assert.deepStrictEqual(items, [
            "w-looping#1 resuming",
            "w-looping#1 lost: restarts kept cutting its turn, so T3 stopped continuing it",
          ]),
        ),
        Story.runs(t, ["cancelled", "cancelled", "cancelled", "cancelled"]),
      );
      assert.deepStrictEqual(yield* openRequests, ["w-looping#1"]);
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect(
    "a worker a usage limit stopped is left alone, and once moved its cut turn is continued",
    () =>
      Effect.gen(function* () {
        const limited = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
        const moved = { instanceId: ProviderInstanceId.make("codex_alt"), model: "gpt-5.4" };
        const twoProviders = Story.make({
          name: "fork-work-restart-usage-limit",
          continueThreadsAfterServerUpdate: true,
          defaultModel: limited,
          providers: { codex: { driver: "codex" }, codex_alt: { driver: "codex" } },
        });
        const { codex_alt } = twoProviders.providers;
        const t = Thread.ref("worker-limited");
        const { worker, seat, start, passDone, recorded } = yield* host();
        yield* seat(seatElsewhere);
        yield* worker("w-limited", t);
        yield* twoProviders(
          Story.runningTurn(t, "refactor parser"),
          Story.emit(
            Provider.turnFailed(t, {
              message: "Usage limit reached",
              class: "usage_limit",
              code: "usage_limit",
              resetInMs: 60 * 60_000,
            }),
          ),
          start(),
          recorded((items) => assert.deepStrictEqual(items, [])),
          Story.runs(t, ["failed"]),
          Story.when(Thread.switchProvider(t, moved)),
          Story.when(Thread.send(t, "go on with the parser")),
          Story.turnStarts(t, /go on with the parser/, { provider: codex_alt }),
          // T3 keys a start's cuts by the clock, so a second cut needs a later time.
          Story.advance("1 minute"),
          start("1970-01-01T01:00:00.000Z"),
          Story.turnStarts(t, undefined, { provider: codex_alt }),
          passDone,
          recorded((items) =>
            assert.deepStrictEqual(items, ["w-limited#1 resuming", "w-limited#1 resumed"]),
          ),
          Story.emit(Provider.turnCompleted(t)),
          Story.runs(t, ["failed", "cancelled", "completed"]),
        );
      }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a record that cannot be read leaves the pinned coordinator today's note", () =>
    Effect.gen(function* () {
      const c = Thread.ref("pinned-coordinator");
      const { start } = yield* host({ unreadable: true });
      yield* story(
        idleTurn(c),
        pin(c),
        start(),
        Story.turnStarts(c, /Run your session-start steps again/),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );
});

describe("Fork: the work record's seat", () => {
  const story = Story.make({
    name: "fork-work-seat",
    continueThreadsAfterServerUpdate: true,
    defaultModel: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    providers: { codex: { driver: "codex" }, codex_alt: { driver: "codex" } },
  });
  const { codex, codex_alt } = story.providers;
  const freshStart = (threadId: ThreadId) => [
    Story.when(Thread.send(threadId, "start over", { freshContext: true })),
    ...Story.turnStarts(threadId, "start over"),
    Story.emit(Provider.turnCompleted(threadId)),
  ];

  it.effect("a new conversation in the seat makes what the last one took on nobody's", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-rotating");
      const { cli, seat, watchSeat, conversation, digest } = yield* host();
      yield* seat(s);
      yield* cli({
        type: "request.open",
        kind: "promise",
        key: "tell-captain",
        detail: "Tell the captain the build is out",
      });
      yield* cli({ type: "request.open", kind: "promise", key: "later", detail: "Not taken on" });
      yield* story(
        watchSeat,
        ...idleTurn(s),
        conversation(1),
        Story.act(
          "the seat takes the first promise on",
          cli({ type: "request.claim", id: 1 }).pipe(Effect.orDie),
        ),
        ...freshStart(s),
        conversation(2),
        // Another provider is another conversation too.
        Story.when(
          Thread.switchProvider(s, {
            instanceId: ProviderInstanceId.make("codex_alt"),
            model: "gpt-5.4",
          }),
        ),
        Story.when(Thread.send(s, "go on elsewhere")),
        // Both of the thread's conversations on the old provider let go.
        ...[1, 2].flatMap(() => [
          Story.call(codex.unloadThread, { threadId: s }),
          Story.succeed(codex.unloadThread),
        ]),
        Story.turnStarts(s, /go on elsewhere/, { provider: codex_alt }),
        Story.emit(Provider.turnCompleted(s)),
        conversation(3),
      );
      const { unclaimed, open } = yield* digest;
      assert.deepStrictEqual(
        unclaimed.map((request) => request.key),
        ["tell-captain"],
      );
      assert.deepStrictEqual(
        open.map((request) => request.key),
        ["later"],
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a restart that continues the seat's turn keeps its conversation", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-continued");
      const { cli, seat, watchSeat, conversation, start, passDone } = yield* host();
      yield* seat(s);
      yield* story(
        watchSeat,
        Story.runningTurn(s, "run the fleet"),
        conversation(1),
        start(),
        Story.turnStarts(s),
        passDone,
        Story.emit(Provider.turnCompleted(s)),
        conversation(1),
        ...freshStart(s),
        conversation(2),
        // Registered again on the same thread, it is named from the same run.
        Story.advance("1 minute"),
        Story.act(
          "the seat is retired and registered again",
          cli({ type: "agent.retire", id: "firstmate" }).pipe(
            Effect.andThen(seat(s)),
            Effect.orDie,
          ),
        ),
        conversation(3),
        ...freshStart(s),
        conversation(4),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a due promise wakes the seat once, however often its time is told", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-due");
      const { cli, seat, watchSeat, fallDue } = yield* host();
      yield* seat(s);
      yield* cli({
        type: "request.open",
        kind: "promise",
        key: "ship-note",
        detail: "Post the ship note",
        due: "1970-01-01T00:01:00.000Z",
      });
      yield* cli({
        type: "request.open",
        kind: "follow-up",
        key: "nightly",
        detail: "Check the nightly run",
        due: "1970-01-01T00:02:00.000Z",
      });
      yield* story(
        ...idleTurn(s),
        watchSeat,
        Story.advance("1 minute"),
        heard(
          "the promise falls due",
          s,
          "message:work-due:1:",
          fallDue(1, "1970-01-01T00:01:00.000Z"),
        ),
        Story.turnStarts(
          s,
          /^Due now: Post the ship note\. It is a promise in the work record \(request 1, `ship-note`/,
        ),
        Story.emit(Provider.turnCompleted(s)),
        // Told again, as by a timer that restarted before it saw its write land.
        Story.act("the timer tells the promise again", fallDue(1, "1970-01-01T00:01:00.000Z")),
        Story.advance("1 minute"),
        heard(
          "the follow-up falls due",
          s,
          "message:work-due:2:",
          fallDue(2, "1970-01-01T00:02:00.000Z"),
        ),
        Story.turnStarts(s, /^Due now: Check the nightly run\. It is a follow-up/),
        Story.emit(Provider.turnCompleted(s)),
        Story.projection(s, (p) =>
          assert.deepStrictEqual(
            messages(p)
              .filter((id) => id.startsWith("message:work-due:"))
              .map((id) => id.split(":")[2]),
            ["1", "2"],
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a seat that wakes only when needed hears nothing from a quiet restart", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-quiet");
      const t = Thread.ref("worker-of-quiet-seat");
      const { worker, seat, start, passDone } = yield* host();
      yield* seat(s, "when-needed");
      yield* worker("w-quiet", t);
      yield* story(
        ...idleTurn(s),
        Story.runningTurn(t, "refactor parser"),
        start(),
        Story.turnStarts(t),
        passDone,
        Story.emit(Provider.turnCompleted(t)),
        Story.runs(s, ["completed"]),
        // A start that finds the worker lost needs the seat.
        Story.when(Thread.delete(t)),
        ...unloads(t),
        Story.advance("1 minute"),
        start("1970-01-01T01:00:00.000Z"),
        Story.turnStarts(s, /Needs you:\n- w-quiet#1 is lost: its thread is gone\./),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );
});

describe("Fork: the work record's workers", () => {
  const story = Story.make({ name: "fork-work-workers", continueThreadsAfterServerUpdate: true });

  it.effect(
    "a worker holds its attempt while its turn runs, the user while it asks, and then nobody",
    () =>
      Effect.gen(function* () {
        const t = Thread.ref("worker-running");
        const { worker, seat, watchWorkers, held } = yield* host();
        yield* seat(seatElsewhere);
        yield* worker("w-running", t);
        yield* story(
          Story.runningTurn(t, "refactor parser"),
          watchWorkers,
          held("w-running#1", "worker running"),
          Story.emit(Provider.approvalRequest(t, { id: "approval" })),
          held("w-running#1", "captain asking"),
          Story.when(Thread.respond(t, "approval", { decision: "accept" })),
          Story.call(Provider.respondToRuntimeRequest, { threadId: t, decision: "accept" }),
          Story.succeed(Provider.respondToRuntimeRequest),
          held("w-running#1", "worker running"),
          Story.emit(Provider.turnCompleted(t)),
          held("w-running#1", "nobody idle"),
        );
      }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a usage limit holds a worker for T3 until it resets", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-limited");
      const { worker, seat, watchWorkers, held, nextLapseAt } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-limited", t);
      yield* story(
        Story.runningTurn(t, "refactor parser"),
        watchWorkers,
        Story.emit(
          Provider.turnFailed(t, {
            message: "Usage limit reached",
            class: "usage_limit",
            code: "usage_limit",
            resetInMs: 60 * 60_000,
          }),
        ),
        held("w-limited#1", "t3 usage-limit"),
      );
      // Nobody holds it from the reset, so it lapses ten minutes after.
      assert.deepStrictEqual(yield* nextLapseAt, {
        id: "w-limited#1",
        since: "1970-01-01T01:00:00Z",
        atMs: 70 * 60_000,
      });
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("nobody holding a worker for ten minutes nudges it once, and next asks the seat", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-of-quiet-worker");
      const t = Thread.ref("worker-quiet");
      const { worker, seat, watchSeat, watchWorkers, held, lapse } = yield* host();
      yield* seat(s);
      yield* worker("w-quiet", t);
      yield* story(
        ...idleTurn(s),
        ...idleTurn(t),
        watchSeat,
        watchWorkers,
        held("w-quiet#1", "nobody idle"),
        Story.advance("10 minutes"),
        heard("the first lapse nudges the worker", t, "message:work-lapse:w-quiet#1:", lapse),
        Story.turnStarts(t, /^The work record has seen nothing hold your task for 10 minutes/),
        held("w-quiet#1", "worker running"),
        Story.emit(Provider.turnCompleted(t)),
        held("w-quiet#1", "nobody idle"),
        Story.advance("10 minutes"),
        heard("the next lapse asks the seat", s, "message:work-due:", lapse),
        Story.turnStarts(s, /^A worker has gone quiet: w-quiet#1 was nudged at /),
        Story.emit(Provider.turnCompleted(s)),
        held("w-quiet#1", "firstmate request"),
        Story.projection(t, (p) =>
          assert.lengthOf(
            messages(p).filter((id) => id.startsWith("message:work-lapse:")),
            1,
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a worker waiting on the captain stays held across a restart", () =>
    Effect.gen(function* () {
      const t = Thread.ref("worker-on-board");
      const { worker, seat, watchWorkers, report, held, start, nextLapseAt } = yield* host();
      yield* seat(seatElsewhere);
      yield* worker("w-board", t);
      yield* story(
        Story.runningTurn(t, "build the review board"),
        watchWorkers,
        Story.act(
          "the worker reports that the board waits on the captain",
          report(t, { state: "working", line: "Board is up", wait: { kind: "captain" } }),
        ),
        Story.emit(Provider.turnCompleted(t)),
        held("w-board#1", "captain waiting-on-captain"),
        start(),
        Story.advance("30 minutes"),
        held("w-board#1", "captain waiting-on-captain"),
      );
      assert.isNull(yield* nextLapseAt);
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("an archived worker past the grace asks the seat, and is never nudged", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-of-archived-worker");
      const t = Thread.ref("worker-archived-quiet");
      const { worker, seat, watchSeat, watchWorkers, held, lapse } = yield* host();
      yield* seat(s);
      yield* worker("w-archived", t);
      yield* story(
        ...idleTurn(s),
        ...idleTurn(t),
        Story.when(Thread.archive(t)),
        ...unloads(t),
        watchSeat,
        watchWorkers,
        held("w-archived#1", "nobody archived"),
        Story.advance("10 minutes"),
        heard("the lapse asks the seat", s, "message:work-due:", lapse),
        Story.turnStarts(s, /^A worker has gone quiet: w-archived#1's thread was archived/),
        Story.emit(Provider.turnCompleted(s)),
        Story.projection(t, (p) =>
          assert.isFalse(messages(p).some((id) => id.startsWith("message:work-lapse:"))),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(config)),
  );

  it.effect("a worker's report reaches the seat once, though servers stop on the way", () =>
    Effect.gen(function* () {
      const s = Thread.ref("seat-of-blocked-worker");
      const t = Thread.ref("worker-blocked");
      const { cli, worker, seat, seatWatcher, watchWorkers, report, held, fallDue, openRequests } =
        yield* host();
      yield* seat(s);
      yield* worker("w-blocked", t);
      const blocked = { state: "blocked", line: "The staging key is missing" } as const;
      let first: Fiber.Fiber<unknown, unknown> | undefined;
      yield* story(
        ...idleTurn(s),
        Story.runningTurn(t, "deploy to staging"),
        watchWorkers,
        // The tool's answer is lost, so the worker reports again.
        Story.act(
          "the worker reports twice",
          Effect.gen(function* () {
            const once = yield* report(t, blocked);
            const again = yield* report(t, blocked);
            assert.deepStrictEqual([once.recorded, again.recorded], [true, false]);
          }),
        ),
        Story.emit(Provider.turnCompleted(t)),
        held("w-blocked#1", "firstmate request"),
        // The server stopped before it woke the seat; the next one's watcher finds the request due.
        Story.act(
          "the next server's seat watcher starts",
          seatWatcher.pipe(Effect.map((fiber) => (first = fiber))),
        ),
        Story.turnStarts(
          s,
          /^A worker reports: w-blocked#1 blocked: The staging key is missing\. It is request 1 /,
        ),
        Story.emit(Provider.turnCompleted(s)),
        Story.act(
          "that server stops, and the one after starts its seat watcher",
          Effect.suspend(() => Fiber.interrupt(first!)).pipe(Effect.andThen(seatWatcher)),
        ),
        // The new watcher handles each change in turn, so by this wake it has passed request 1.
        Story.act(
          "a promise is made for the next minute",
          cli({
            type: "request.open",
            kind: "promise",
            key: "ship-note",
            detail: "Post the ship note",
            due: "1970-01-01T00:01:00.000Z",
          }).pipe(Effect.orDie),
        ),
        Story.advance("1 minute"),
        heard(
          "the promise falls due",
          s,
          "message:work-due:2:",
          fallDue(2, "1970-01-01T00:01:00.000Z"),
        ),
        Story.turnStarts(s, /^Due now: Post the ship note\./),
        Story.emit(Provider.turnCompleted(s)),
        Story.projection(s, (p) =>
          assert.deepStrictEqual(
            messages(p)
              .filter((id) => id.startsWith("message:work-due:"))
              .map((id) => id.split(":")[2]),
            ["1", "2"],
          ),
        ),
      );
      assert.sameMembers(yield* openRequests, ["w-blocked#1", "ship-note"]);
    }).pipe(Effect.scoped, Effect.provide(config)),
  );
});
