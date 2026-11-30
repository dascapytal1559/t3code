import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as UsageClaims from "./UsageClaims.ts";
import * as UsageClose from "./UsageClose.ts";
import * as UsageLabels from "./UsageLabels.ts";
import * as UsageLabelStore from "./UsageLabelStore.ts";
import * as UsageOrigins from "./UsageOrigins.ts";
import * as UsageSessionRegister from "./UsageSessionRegister.ts";
import { seedMessage, seedRun, seedThread } from "./usageOriginsTestSeed.ts";

const phone = {
  createdBy: "user",
  creationSource: "web",
  origin: { surface: "web", deviceType: "mobile" },
};
const computer = { ...phone, origin: { surface: "desktop", deviceType: "desktop" } };
const fromMcp = {
  createdBy: "agent",
  creationSource: "mcp",
  origin: { surface: "mcp", deviceType: "bot" },
};
const wake = {
  createdBy: "agent",
  creationSource: "provider",
  notification: { source: { kind: "background_task" }, outcome: "completed" },
};
// After T3 began recording devices, where born labels can start.
const iso = (clock: string) => `2026-11-20T${clock.length === 5 ? `${clock}:00` : clock}.000Z`;
const time = (clock: string) => Date.parse(iso(clock));
const clockOf = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms)).slice(11, 23);

const layerWith = (registrations: readonly UsageSessionRegister.SessionRegistration[]) =>
  UsageLabels.layer.pipe(
    Layer.provideMerge(
      UsageOrigins.layer.pipe(
        Layer.provide(
          Layer.mock(UsageSessionRegister.UsageSessionRegister)({
            read: (fromMs, untilMs) =>
              Effect.succeed(
                registrations.filter(
                  (entry) => entry.startedAtMs >= fromMs && entry.startedAtMs < untilMs,
                ),
              ),
          }),
        ),
      ),
    ),
    Layer.provideMerge(UsageClaims.layer),
    Layer.provideMerge(Layer.merge(Sqlite.layerMemory, NodeServices.layer)),
  );

/** A turn started and running; `finish` ends it. */
const start = (id: string, ordinal: number, threadId: string, from: string, message: object) =>
  seedRun({
    id,
    ordinal,
    threadId,
    sessionId: `${threadId}-session`,
    startedAt: iso(from),
    message: { ...message },
  });
const finish = (id: string, clock: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE orchestration_v2_projection_provider_turns SET completed_at = ${iso(clock)}
      WHERE provider_turn_id = ${`turn-${id}`}
    `;
    yield* sql`
      UPDATE orchestration_v2_projection_runs SET completed_at = ${iso(clock)}
      WHERE run_id = ${`run-${id}`}
    `;
  });

const labelling = Effect.gen(function* () {
  const labels = yield* UsageLabels.UsageLabels;
  const origins = yield* UsageOrigins.UsageOrigins;
  const claims = yield* UsageClaims.UsageClaims;
  const store = UsageLabelStore.makeLabelStore(yield* SqlClient.SqlClient);
  /** A pass as the reactor runs one, just after something happened. */
  const passAt = (clock: string) =>
    TestClock.setTime(time(clock)).pipe(Effect.andThen(labels.catchUp));
  const summary = (key: UsageOrigins.UsageOriginKey) =>
    [
      key.origin,
      key.reason,
      ...(key.claim === undefined ? [] : [`${key.claim} claim`]),
      ...(key.registered === true ? ["registered"] : []),
      ...(key.root === undefined ? [] : [key.root.messageId]),
    ].join(" ");
  const rowsOf = (sessionId: string) =>
    store
      .sessionLabels([sessionId], Number.MAX_SAFE_INTEGER)
      .pipe(
        Effect.map((rows) =>
          rows
            .toSorted((a, b) => a.fromMs - b.fromMs)
            .map((row) => `${clockOf(row.fromMs)} ${summary(row.key)}`),
        ),
      );
  const promptOf = (messageId: string) =>
    store
      .promptLabels(0, Number.MAX_SAFE_INTEGER)
      .pipe(
        Effect.map((prompts) =>
          prompts.flatMap((prompt) =>
            prompt.messageId === messageId ? [summary(prompt.key)] : [],
          ),
        ),
      );
  /** Each record's born label against the live reader's, as the close compares them. */
  const differing = (records: readonly UsageOrigins.OriginRecord[]) =>
    Effect.gen(function* () {
      const live = new UsageOrigins.UsageOriginIndex(
        yield* origins.read(time("00:00"), time("23:59")),
      );
      const born = new UsageClose.ClosedLabels(
        yield* store.sessionLabels(
          records.map((record) => record.sessionId),
          Number.MAX_SAFE_INTEGER,
        ),
      );
      return records.flatMap((record) => {
        const derived = live.lookup(record);
        const stored = born.labelAt(record);
        return UsageClose.sameKey(derived, stored)
          ? []
          : [
              `${record.sessionId} ${clockOf(record.timestampMs)}: ${summary(derived)} / ${
                stored === undefined ? "none" : summary(stored)
              }`,
            ];
      });
    });
  return { labels, origins, claims, passAt, rowsOf, promptOf, differing };
});

/** A morning with a crew, a reply on a crew box, a named wake and sessions registered outside T3. */
const morning = [
  { at: "01:00:10", act: seedThread({ id: "firstmate", coordinator: true }) },
  { at: "01:00:10", act: start("fm-1", 1, "firstmate", "01:00:10", phone) },
  {
    at: "01:01:05",
    act: Effect.gen(function* () {
      const launch = yield* (yield* UsageOrigins.UsageOrigins).originAt(
        "firstmate",
        time("01:01:05"),
      );
      yield* seedThread({
        id: "worker",
        crewOf: "firstmate",
        createdAt: iso("01:01:05"),
        usageOrigin: UsageOrigins.storedOrigin(launch!.key, launch!.atMs),
      });
    }),
  },
  { at: "01:01:10", act: start("w1", 1, "worker", "01:01:10", fromMcp) },
  { at: "01:03:20", act: finish("fm-1", "01:03:20") },
  { at: "01:09:40", act: finish("w1", "01:09:40") },
  {
    at: "01:12:30",
    act: start("fm-reply", 2, "firstmate", "01:12:30", {
      ...computer,
      crewNote: { threadId: "worker", kind: "reply" },
    }),
  },
  { at: "01:12:45", act: start("w2", 2, "worker", "01:12:45", fromMcp) },
  {
    at: "01:13:15",
    act: seedMessage({
      id: "fm-steer",
      threadId: "firstmate",
      runId: "run-fm-reply",
      createdAt: iso("01:13:15"),
      payload: phone,
    }),
  },
  { at: "01:14:00", act: finish("fm-reply", "01:14:00") },
  { at: "01:20:10", act: finish("w2", "01:20:10") },
  {
    at: "01:30:20",
    act: seedThread({
      id: "task",
      crewOf: "firstmate",
      createdAt: iso("01:30:20"),
      environment: { FM_TASK_ID: "task-a", FM_HOME: "/fm" },
      usageOrigin: UsageOrigins.storedOrigin(UsageOrigins.LAUNCHED_UPKEEP),
    }),
  },
  { at: "01:30:25", act: start("t1", 1, "task", "01:30:25", fromMcp) },
  { at: "01:40:00", act: finish("t1", "01:40:00") },
  { at: "02:00:10", act: start("fm-wake", 3, "firstmate", "02:00:10", wake) },
  {
    at: "02:00:40",
    act: Effect.gen(function* () {
      yield* (yield* UsageClaims.UsageClaims).claim({
        target: { kind: "run", runId: "run-fm-wake" },
        value: { device: "phone" },
      });
      yield* (yield* UsageLabels.UsageLabels).named("run-fm-wake");
    }),
  },
  { at: "02:04:30", act: finish("fm-wake", "02:04:30") },
];

const morningRegistrations: readonly UsageSessionRegister.SessionRegistration[] = [
  // T3's own session registers too.
  {
    sessionId: "worker-session",
    startedAtMs: time("01:01:10"),
    provider: "claudeAgent",
    threadId: "worker",
  },
  {
    sessionId: "task-review",
    startedAtMs: time("01:31:05"),
    provider: "codex",
    fmTaskId: "task-a",
    fmHome: "/fm",
  },
  {
    sessionId: "elsewhere",
    startedAtMs: time("01:35:30"),
    provider: "codex",
    threadId: "unknown-thread",
  },
];

/** Every label written, in a stable order. */
const allLabels = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    sessions: yield* sql`SELECT * FROM usage_session_labels ORDER BY session_id, from_ms`,
    work: yield* sql`SELECT * FROM usage_work_labels ORDER BY thread_id, from_ms`,
    prompts: yield* sql`SELECT * FROM usage_prompt_labels ORDER BY message_id`,
  };
});

describe("UsageLabels", () => {
  it.effect("writes each label as the event that decides it happens, as Usage reads it", () =>
    Effect.gen(function* () {
      const { origins, passAt, rowsOf, differing } = yield* labelling;
      yield* seedThread({ id: "firstmate", coordinator: true });

      // A turn typed on the phone.
      yield* start("fm-phone", 1, "firstmate", "01:00", phone);
      yield* passAt("01:00:01");
      assert.deepStrictEqual(yield* rowsOf("firstmate-session"), [
        "01:00:00.000 phone typed message-fm-phone",
      ]);

      // A launch from it: the worker is born where that turn counts.
      const launch = yield* origins.originAt("firstmate", time("01:01"));
      yield* seedThread({
        id: "worker",
        crewOf: "firstmate",
        createdAt: iso("01:01"),
        usageOrigin: UsageOrigins.storedOrigin(launch!.key, launch!.atMs),
      });
      yield* start("w1", 1, "worker", "01:01", fromMcp);
      yield* passAt("01:01:02");
      assert.deepStrictEqual(yield* rowsOf("worker-session"), [
        "01:01:00.000 phone inherited message-fm-phone",
      ]);

      // A review the worker starts outside T3 registers from it.
      yield* passAt("01:20:05");
      assert.deepStrictEqual(yield* rowsOf("review-session"), [
        "01:20:00.000 phone inherited registered message-fm-phone",
      ]);

      // A prompt typed on the computer mid-turn splits the turn there.
      yield* seedMessage({
        id: "fm-steer",
        threadId: "firstmate",
        runId: "run-fm-phone",
        createdAt: iso("01:25"),
        payload: computer,
      });
      yield* passAt("01:25:01");
      yield* finish("fm-phone", "01:28");
      yield* finish("w1", "01:30");
      yield* passAt("01:31");
      assert.deepStrictEqual(yield* rowsOf("firstmate-session"), [
        "01:00:00.000 phone typed message-fm-phone",
        "01:25:00.000 computer typed fm-steer",
        // Its end, after which nothing runs in it.
        "01:28:00.001 computer typed fm-steer",
      ]);

      // A reply typed on the worker's box between its turns moves its work, and the review.
      yield* start("fm-reply", 2, "firstmate", "02:00", {
        ...computer,
        crewNote: { threadId: "worker", kind: "reply" },
      });
      yield* passAt("02:00:01");
      yield* finish("fm-reply", "02:02");
      assert.deepStrictEqual(yield* rowsOf("worker-session"), [
        "01:01:00.000 phone inherited message-fm-phone",
        "01:30:00.001 phone inherited message-fm-phone",
        "02:00:00.000 computer inherited message-fm-reply",
      ]);
      assert.deepStrictEqual(yield* rowsOf("review-session"), [
        "01:20:00.000 phone inherited registered message-fm-phone",
        "02:00:00.000 computer inherited registered message-fm-reply",
      ]);

      // An upkeep launch counts to the computer, though the turn that launched it was typed.
      yield* start("fm-goodnight", 3, "firstmate", "03:00", phone);
      yield* seedThread({
        id: "routine",
        crewOf: "firstmate",
        createdAt: iso("03:01"),
        usageOrigin: UsageOrigins.storedOrigin(UsageOrigins.LAUNCHED_UPKEEP),
      });
      yield* start("routine-1", 1, "routine", "03:01", fromMcp);
      yield* passAt("03:01:02");
      yield* finish("fm-goodnight", "03:05");
      yield* finish("routine-1", "03:20");
      // A pass well after the last: the settle window is passed, and nothing is lost.
      yield* passAt("04:00");
      assert.deepStrictEqual(yield* rowsOf("routine-session"), [
        "03:01:00.000 computer upkeep",
        "03:20:00.001 computer upkeep",
      ]);
      // A session registered from a thread this server does not have is labelled all the same.
      assert.deepStrictEqual(yield* rowsOf("elsewhere-session"), [
        "01:40:00.000 unknown unmatchedRegistration",
      ]);

      // Every record counts where Usage's own reader says.
      const records = [
        ["firstmate-session", ["01:05", "01:26", "01:40", "03:02"]],
        ["worker-session", ["01:10", "01:45", "02:30"]],
        ["review-session", ["01:21", "01:59", "02:01"]],
        ["routine-session", ["03:10", "03:30"]],
        ["elsewhere-session", ["01:41", "03:00"]],
      ].flatMap(([sessionId, clocks]) =>
        (clocks as string[]).map((clock) => ({
          sessionId: sessionId as string,
          timestampMs: time(clock),
        })),
      );
      assert.deepStrictEqual(yield* differing(records), []);
      // And the close, sealing them, finds the born labels the same. A session that started after
      // the last pass has no born label yet, so it is not counted as differing.
      yield* TestClock.setTime(time("23:59"));
      const late = { sessionId: "late-session", timestampMs: time("06:30") };
      // A terminal session T3 never registered has no born label, which is not a difference.
      const terminal = { sessionId: "terminal-session", timestampMs: time("02:10") };
      const closed = yield* origins.close(time("12:00"), [...records, late, terminal]);
      assert.deepStrictEqual(closed.closed ? closed.born : closed, {
        records: records.length + 1,
        differingRecords: 0,
        unbornRecords: 1,
        prompts: 6,
        differingPrompts: 0,
        byReason: {},
      });
    }).pipe(
      Effect.provide(
        layerWith([
          {
            sessionId: "review-session",
            startedAtMs: time("01:20"),
            provider: "codex",
            threadId: "worker",
          },
          {
            sessionId: "elsewhere-session",
            startedAtMs: time("01:40"),
            provider: "codex",
            threadId: "another-environments-thread",
          },
          { sessionId: "late-session", startedAtMs: time("06:00"), provider: "codex" },
        ]),
      ),
    ),
  );

  it.effect("labels a thread again after passes could not, once its moment is past", () =>
    Effect.gen(function* () {
      const { passAt, rowsOf } = yield* labelling;
      const sql = yield* SqlClient.SqlClient;
      yield* seedThread({ id: "firstmate", coordinator: true });
      yield* passAt("00:50");
      yield* start("fm-phone", 1, "firstmate", "01:00", phone);
      // Failing until the turn's start is past the settle window the next pass writes again.
      yield* sql`ALTER TABLE usage_work_labels RENAME TO usage_work_labels_away`;
      yield* passAt("01:00:05");
      yield* passAt("01:06");
      yield* sql`ALTER TABLE usage_work_labels_away RENAME TO usage_work_labels`;
      assert.deepStrictEqual(yield* rowsOf("firstmate-session"), []);
      yield* passAt("01:07");
      assert.deepStrictEqual(yield* rowsOf("firstmate-session"), [
        "01:00:00.000 phone typed message-fm-phone",
      ]);
    }).pipe(Effect.provide(layerWith([]))),
  );

  it.effect("names a wake while it runs, and refuses a name given after it ended", () =>
    Effect.gen(function* () {
      const { labels, origins, claims, passAt, rowsOf, promptOf, differing } = yield* labelling;
      yield* seedThread({ id: "firstmate", coordinator: true });
      yield* seedThread({ id: "task", crewOf: "firstmate", createdAt: iso("00:30") });
      yield* start("task-1", 1, "task", "00:30", phone);
      yield* finish("task-1", "00:40");

      // A wake is upkeep until FirstMate's drain names it, three seconds in, for the task.
      yield* start("fm-wake", 1, "firstmate", "04:00", wake);
      yield* passAt("04:00:01");
      assert.deepStrictEqual(yield* rowsOf("firstmate-session"), ["04:00:00.000 computer upkeep"]);
      yield* TestClock.setTime(time("04:00:03"));
      const bound = yield* origins.originAt("task", time("04:00:03"));
      const { origin, ...binding } = UsageOrigins.storedOrigin(bound!.key, bound!.atMs)!;
      yield* claims.claim({
        target: { kind: "run", runId: "run-fm-wake" },
        value: { device: origin as "phone", bound: binding },
      });
      assert.strictEqual(yield* labels.named("run-fm-wake"), "written");
      assert.deepStrictEqual(yield* rowsOf("firstmate-session"), [
        "04:00:00.000 phone inherited run claim message-task-1",
      ]);
      assert.deepStrictEqual(yield* promptOf("message-fm-wake"), [
        "phone inherited run claim message-task-1",
      ]);
      yield* finish("fm-wake", "04:10");

      // The voice journal's wake: the drain names it the phone.
      yield* start("fm-journal", 2, "firstmate", "05:00", wake);
      yield* passAt("05:00:01");
      yield* TestClock.setTime(time("05:00:02"));
      yield* claims.claim({
        target: { kind: "run", runId: "run-fm-journal" },
        value: { device: "phone" },
      });
      assert.strictEqual(yield* labels.named("run-fm-journal"), "written");
      yield* finish("fm-journal", "05:05");

      // A name given after a wake ended changes nothing it was born with, now or in later passes.
      yield* start("fm-late", 3, "firstmate", "06:00", wake);
      yield* passAt("06:00:01");
      yield* finish("fm-late", "06:10");
      yield* passAt("06:11");
      yield* TestClock.setTime(time("06:20"));
      yield* claims.claim({
        target: { kind: "run", runId: "run-fm-late" },
        value: { device: "phone" },
      });
      assert.strictEqual(yield* labels.named("run-fm-late"), "refused");
      // The journal's wake named again after it ended still counts as named while it ran.
      yield* claims.claim({
        target: { kind: "run", runId: "run-fm-journal" },
        value: { device: "phone" },
      });
      assert.deepStrictEqual(
        (yield* claims.readRuns(["run-fm-journal", "run-fm-late"], { whileRunning: true })).map(
          (claim) => claim.target,
        ),
        ["run-fm-journal"],
      );
      yield* passAt("06:21");
      assert.deepStrictEqual(yield* rowsOf("firstmate-session"), [
        "04:00:00.000 phone inherited run claim message-task-1",
        "04:10:00.001 phone inherited run claim message-task-1",
        "05:00:00.000 phone journal run claim",
        "05:05:00.001 phone journal run claim",
        "06:00:00.000 computer upkeep",
        "06:10:00.001 computer upkeep",
      ]);

      // The live reader takes the late name; the close counts that difference by its reasons.
      const records = ["04:05", "05:02", "06:05"].map((clock) => ({
        sessionId: "firstmate-session",
        timestampMs: time(clock),
      }));
      assert.deepStrictEqual(yield* differing(records), [
        "firstmate-session 06:05:00.000: phone journal run claim / computer upkeep",
      ]);
      yield* TestClock.setTime(time("23:59"));
      const closed = yield* origins.close(time("12:00"), records);
      assert.deepStrictEqual(closed.closed ? closed.born : closed, {
        records: 3,
        differingRecords: 1,
        unbornRecords: 0,
        prompts: 4,
        differingPrompts: 1,
        byReason: {
          "record: phone journal run claim -> computer upkeep": 1,
          "prompt: phone journal run claim -> computer upkeep": 1,
        },
      });
    }).pipe(Effect.provide(layerWith([]))),
  );
  it.effect(
    "writes the same labels passing once a minute, with its indexes, as after every event",
    () =>
      Effect.gen(function* () {
        const settled = time("02:30");
        // Before: a pass a second after each event, on the schema without the label pass's lookups.
        const everyEvent = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const labels = yield* UsageLabels.UsageLabels;
          yield* sql`DROP INDEX usage_messages_crew_reply_idx`;
          yield* sql`DROP INDEX usage_provider_threads_native_idx`;
          yield* sql`DROP INDEX usage_threads_fm_task_idx`;
          for (const step of morning) {
            yield* TestClock.setTime(time(step.at));
            yield* step.act;
            yield* TestClock.setTime(time(step.at) + 1000);
            yield* labels.catchUp;
          }
          yield* TestClock.setTime(settled);
          yield* labels.catchUp;
          return yield* allLabels;
        }).pipe(Effect.provide(layerWith(morningRegistrations)));
        // After: a pass on every minute, whatever happened in it.
        const everyMinute = yield* Effect.gen(function* () {
          const labels = yield* UsageLabels.UsageLabels;
          const pending = [...morning];
          for (let minute = time("01:00"); minute <= settled; minute += 60_000) {
            while (pending.length > 0 && time(pending[0]!.at) < minute) {
              const step = pending.shift()!;
              yield* TestClock.setTime(time(step.at));
              yield* step.act;
            }
            yield* TestClock.setTime(minute);
            yield* labels.catchUp;
          }
          return yield* allLabels;
        }).pipe(Effect.provide(layerWith(morningRegistrations)));

        assert.deepStrictEqual(everyMinute, everyEvent);
        // Every lookup the indexes serve had something to find.
        assert.deepStrictEqual(
          everyMinute.sessions.map(
            (row) =>
              `${row["session_id"]} ${clockOf(Number(row["from_ms"]))} ${row["origin"]} ${row["reason"]}${
                row["registered"] === 1 ? " registered" : ""
              } ${row["root_message_id"]}`,
          ),
          [
            "elsewhere 01:35:30.000 unknown unmatchedRegistration null",
            "firstmate-session 01:00:10.000 phone typed message-fm-1",
            "firstmate-session 01:03:20.001 phone typed message-fm-1",
            "firstmate-session 01:12:30.000 computer typed message-fm-reply",
            "firstmate-session 01:13:15.000 phone typed fm-steer",
            "firstmate-session 01:14:00.001 phone typed fm-steer",
            "firstmate-session 02:00:10.000 phone journal null",
            "firstmate-session 02:04:30.001 phone journal null",
            // Found by its FirstMate task; the worker's own session registering adds nothing.
            "task-review 01:31:05.000 computer upkeep registered null",
            "task-session 01:30:25.000 computer upkeep null",
            "task-session 01:40:00.001 computer upkeep null",
            "worker-session 01:01:10.000 phone inherited message-fm-1",
            "worker-session 01:09:40.001 phone inherited message-fm-1",
            // The reply typed on its box.
            "worker-session 01:12:30.000 computer inherited message-fm-reply",
            "worker-session 01:12:45.000 computer inherited message-fm-reply",
            "worker-session 01:20:10.001 computer inherited message-fm-reply",
          ],
        );
      }),
  );
});
