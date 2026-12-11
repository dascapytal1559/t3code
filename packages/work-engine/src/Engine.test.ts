import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { exportBacklog } from "./backlog/exportBacklog.ts";
import { encodeReason, sha256 } from "./backlog/holdRecords.ts";
import { planImport } from "./backlog/importBacklog.ts";
import type { CommandMeta, WorkCommand } from "./commands.ts";
import { execute } from "./Engine.ts";
import { migrate } from "./Migrations.ts";
import { listDecisions, listEvents, listTasks, readyTasks, showTask, workView } from "./queries.ts";

const record = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* migrate();
  }),
).pipe(
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
  Layer.provideMerge(DateTime.layerCurrentZoneNamed("UTC")),
);

let requests = 0;
const cli = (command: WorkCommand, meta: Partial<CommandMeta> = {}) =>
  execute(command, { door: "cli", actor: "test", requestId: `request-${++requests}`, ...meta });
const refusal = (command: WorkCommand, meta: Partial<CommandMeta> = {}) =>
  cli(command, meta).pipe(
    Effect.flip,
    Effect.map((error) => (error._tag === "WorkRefused" ? error.rule : error._tag)),
  );

const releasedWords = 'His words: "yes.\n\nDo it."';
const evidence = "Status key resolved: k in reused's status log";

// One item of every shape FirstMate's backlog holds: each hold kind, a parked call and parked
// work, an answer with a blank line inside it, an answer that closed its own question, a hold
// with no kind, a blocker in the archive, and an id used twice.
const BACKLOG = `# Backlog

## In flight
- [ ] run-one - SHIP Build the thing (repo: alpha) (since 2026-01-02)
  Worker notes line one.

  Second paragraph.

- [ ] call-open - Which colour? (repo: alpha) (kind: captain) (since 2026-01-03) (hold: ${encodeReason("Pick a colour (a) red (b) blue")}) (hold-kind: captain)
  Captain hold set: 2026-01-03T04:05:06Z
  Captain hold origin: run-one
  Captain hold key: colour on run-one

  Context for the call.

## Queued
- [ ] ready-one - Plain queued task blocked-by: reused (repo: beta) (kind: task) (priority: 1) (since 2026-01-04)
- [ ] blocked-one - Waits on the runner blocked-by: run-one (kind: task) (since 2026-01-04)
- [ ] an-idea - Maybe one day (kind: idea) (since 2026-01-05)
- [ ] later-one - Not yet (kind: ship) (since 2026-01-05) (hold: after the launch) (hold-kind: future) (hold-until: 2026-02-01)
- [ ] outside-one - Needs the vendor (kind: task) (since 2026-01-05) (hold: vendor reply) (hold-kind: external)
  Captain hold set: 2026-01-05T01:02:03Z

  Vendor notes.
- [ ] parked-call - Should we buy it? (kind: captain) (since 2026-01-06) (hold: ${encodeReason("Buy it (yes/no)?")}) (hold-kind: parked)
  Captain hold set: 2026-01-06T01:00:00Z
  Captain hold origin: run-one

  Background.

  Parked: 2026-01-07T02:00:00Z: park this for now
- [ ] parked-work - Tidy the shed (kind: task) (since 2026-01-06) (hold: ${encodeReason("Parked: 2026-01-07T03:00:00Z: later")}) (hold-kind: parked)
- [ ] released-one - Build after his yes (kind: ship) (since 2026-01-06)
  Resolution recorded by fm-captain-hold.
  Recorded at: 2026-01-06T05:00:00Z
  Decision digest: ${sha256(releasedWords)}
  Resolution mode: released
  Question asked: ${encodeReason("Build it (yes/no)?")}

  Captain decision:
  ${releasedWords.split("\n").join("\n  ").replace("\n  \n", "\n\n")}

  Captain hold origin: run-one

  Plan notes.
- [ ] undated-hold - Legacy hold with no kind (kind: task) (since 2026-01-06) (hold: someday) (hold-until: 2026-03-01)

## Done
- [x] closed-call - Old question (kind: captain) (done 2026-01-02) (hold: plain old reason) (hold-kind: captain)
  Resolution recorded by fm-captain-hold.
  Decision digest: ${sha256("No.")}
  Resolution mode: answered

  Captain decision:
  No.
  Selected answer: B

  Captain hold origin: run-one
- [x] old-done - Finished thing data/x/report.md (repo: beta) (kind: scout) (reported 2026-01-01)
`;
const ARCHIVE = `
## Archived 2026-01-01
- [x] reused - First life (kind: task) (done 2025-12-30)

## Archived 2026-01-01
- [x] reused - Second life (kind: task) (done 2025-12-31)
  Resolution recorded by fm-captain-hold.
  Decision digest: ${sha256(evidence)}
  Resolution mode: key-released

  Reconciliation evidence:
  ${evidence}

`;

const imported = cli({ type: "record.import", backlog: BACKLOG, archive: ARCHIVE });

it.effect("an import gives both files back byte for byte, with every hold typed", () =>
  Effect.gen(function* () {
    const report = yield* imported;
    assert.deepStrictEqual(
      [
        report.keptAsText,
        report.unkept,
        report.refused,
        report.linksToNowhere,
        report.unverifiedAnswers,
      ],
      [[], [], [], [], 0],
    );
    assert.deepStrictEqual(yield* exportBacklog(), { backlog: BACKLOG, archive: ARCHIVE });

    const call = yield* showTask("call-open");
    assert.deepStrictEqual(
      [
        call?.decision?.question,
        call?.decision?.askedAt,
        call?.decision?.origin,
        call?.decision?.statusKey,
      ],
      ["Pick a colour (a) red (b) blue", "2026-01-03T04:05:06Z", "run-one", "colour"],
    );
    assert.strictEqual(call?.notes, "\nContext for the call.");
    const parkedCall = yield* showTask("parked-call");
    assert.deepStrictEqual(
      [
        parkedCall?.decision?.question,
        parkedCall?.waits[0]?.words,
        parkedCall?.reasons.map((reason) => reason.kind),
      ],
      ["Buy it (yes/no)?", "park this for now", ["parked"]],
    );
    const parkedWork = yield* showTask("parked-work");
    assert.deepStrictEqual(
      [parkedWork?.decision, parkedWork?.waits[0]?.parkedAt],
      [null, "2026-01-07T03:00:00Z"],
    );
    // The answer keeps its blank line because its digest says where it ends.
    const released = yield* showTask("released-one");
    assert.deepStrictEqual(
      [
        released?.decisions[0]?.answer,
        released?.decisions[0]?.question,
        released?.decisions[0]?.origin,
      ],
      [releasedWords, "Build it (yes/no)?", "run-one"],
    );
    // A finished call that still showed its question was answered by the block on top of it.
    const closed = yield* showTask("closed-call");
    assert.deepStrictEqual(
      closed?.decisions.map((decision) => [
        decision.state,
        decision.question,
        decision.answer,
        decision.selected,
      ]),
      [["answered", "plain old reason", "No.", "B"]],
    );
    // A blocker of a reused name means the one closed last, which is done, so nothing is blocked.
    assert.deepStrictEqual(
      (yield* readyTasks()).map((task) => task.slug),
      ["ready-one", "released-one"],
    );
    assert.deepStrictEqual(
      (yield* listTasks())
        .filter((task) => task.status === "waiting")
        .map((task) => [task.slug, ...task.reasons.map((reason) => reason.kind)]),
      [
        // Started, but a question to the user stops it: waiting, not running.
        ["call-open", "decision"],
        ["blocked-one", "blocked"],
        ["an-idea", "idea"],
        ["later-one", "not-before"],
        ["outside-one", "external"],
        ["parked-call", "parked"],
        ["parked-work", "parked"],
        ["undated-hold", "not-before"],
      ],
    );
    // A request opened by hand stays open until someone resolves it.
    yield* cli({ type: "request.open", kind: "invariant", key: "by-hand", detail: "Look at this" });
    assert.deepStrictEqual(
      yield* execute(
        { type: "record.check" },
        { door: "engine", actor: "checker", requestId: "check" },
      ),
      { findings: 0, opened: 0, cleared: 0 },
    );
  }).pipe(Effect.provide(record)),
);

it("an import names the finished items its export could not give back in place", () => {
  const backlog = (done: string) => `# Backlog\n\n## In flight\n\n## Queued\n\n## Done\n${done}\n`;
  const finished = (count: number) =>
    Array.from(
      { length: count },
      (_, index) => `- [x] d${index} - Done ${index} (done 2026-01-01)`,
    );
  const report = (done: string) => planImport(backlog(done), "", "1970-01-01T00:00:00Z").report;
  assert.deepStrictEqual(
    [
      report(finished(10).join("\n")).unkept,
      report(finished(11).join("\n")).unkept.length,
      report("- [x] undated - No closing date").refused,
    ],
    [[], 1, ["undated: a finished item with no closing date"]],
  );
});

it.effect("a record changed after the import still exports a backlog the old format reads", () =>
  Effect.gen(function* () {
    yield* imported;
    yield* cli({
      type: "decision.answer",
      slug: "call-open",
      words: "Blue (b).",
      mode: "released",
    });
    yield* cli({ type: "task.unpark", slug: "parked-call" });
    yield* cli({
      type: "task.add",
      slug: "new-one",
      title: "Added later",
      kind: "ship",
      project: "alpha",
      blockedBy: ["run-one"],
    });
    yield* cli({
      type: "wait.set",
      slug: "new-one",
      kind: "external",
      reason: "the bank (again)",
      until: "2026-04-01",
    });
    yield* cli({
      type: "decision.ask",
      slug: "ready-one",
      question: "Ship it (yes/no)?",
      origin: "run-one",
    });
    yield* cli({ type: "task.done", slug: "run-one" });
    // Reopened and finished again, an archived task is finished in the backlog, not its old section.
    yield* cli({ type: "task.reopen", slug: "reused" });
    yield* cli({ type: "task.done", slug: "reused" });

    const files = yield* exportBacklog();
    assert.deepStrictEqual(
      [files.archive.includes("Second life"), files.backlog.includes("- [x] reused - Second life")],
      [false, true],
    );
    const again = planImport(files.backlog, files.archive, "1970-01-01T00:00:00Z");
    assert.deepStrictEqual(
      [again.report.refused, again.report.unkept, again.report.keptAsText],
      [[], [], []],
    );
    const row = (slug: string) =>
      again.tasks.find((task) => task.slug === slug && task.state !== "done");
    const open = (slug: string) =>
      again.decisions.find(
        (decision) => decision.task_id === row(slug)?.id && decision.state === "open",
      );
    assert.deepStrictEqual(
      [open("call-open"), open("parked-call")?.question, open("ready-one")?.origin, row("run-one")],
      [undefined, "Buy it (yes/no)?", "run-one", undefined],
    );
    assert.deepStrictEqual(
      again.decisions
        .filter((decision) => decision.task_id === row("call-open")?.id)
        .map((decision) => [decision.state, decision.answer, decision.question]),
      [["answered", "Blue (b).", "Pick a colour (a) red (b) blue"]],
    );
    assert.deepStrictEqual(
      again.waits
        .filter((wait) => wait.task_id === row("new-one")?.id)
        .map((wait) => [wait.kind, wait.reason, wait.until]),
      [["external", "the bank (again)", "2026-04-01"]],
    );
  }).pipe(Effect.provide(record)),
);

it.effect("a repeated request id returns the first result and changes nothing", () =>
  Effect.gen(function* () {
    const add: WorkCommand = { type: "task.add", slug: "once", title: "Only once", kind: "task" };
    const first = yield* cli(add, { requestId: "same" });
    const second = yield* cli(add, { requestId: "same" });
    assert.deepStrictEqual(second, { ...first, replayed: true });
    assert.strictEqual((yield* listEvents({})).length, 1);
    assert.deepStrictEqual(
      [
        yield* refusal({ type: "task.start", slug: "once" }, { requestId: "same" }),
        yield* refusal({ ...add, slug: "other" }, { requestId: "same" }),
      ],
      ["request-id-reused", "request-id-reused"],
    );
    // A refused command leaves no trace, so the same id may be sent again once it would pass.
    assert.strictEqual(
      yield* refusal({ type: "task.start", slug: "missing" }, { requestId: "later" }),
      "no-open-task",
    );
    yield* cli({ type: "task.start", slug: "once" }, { requestId: "later" });
    assert.strictEqual((yield* showTask("once"))?.status, "running");
  }).pipe(Effect.provide(record)),
);

it.effect("commands are refused by the rules FirstMate's wrapper used to hold", () =>
  Effect.gen(function* () {
    yield* imported;
    const sql = yield* SqlClient.SqlClient;
    assert.deepStrictEqual(
      [
        yield* refusal(
          { type: "task.add", slug: "x", title: "T", kind: "task" },
          { door: "agent" },
        ),
        yield* refusal({ type: "task.add", slug: "x", title: "T", kind: "task" }, { door: "app" }),
        yield* refusal({ type: "task.start", slug: "an-idea" }),
        yield* refusal({ type: "task.start", slug: "parked-work" }),
        yield* refusal({ type: "decision.ask", slug: "parked-work", question: "Now?" }),
        yield* refusal({ type: "task.park", slug: "later-one", words: "park it" }),
        yield* refusal({ type: "task.add", slug: "call-open", title: "Twice", kind: "task" }),
        yield* refusal({
          type: "task.add",
          slug: "tagged",
          title: "Ends in a tag (repo: alpha)",
          kind: "task",
        }),
        yield* refusal({
          type: "link.add",
          slug: "run-one",
          kind: "blocked-by",
          target: "blocked-one",
        }),
        yield* refusal({
          type: "link.add",
          slug: "run-one",
          kind: "blocked-by",
          target: "nowhere",
        }),
        yield* refusal({ type: "task.start", slug: "Not a slug" }),
        yield* refusal({ type: "task.update", slug: "run-one", kind: "idea" }),
        yield* refusal({
          type: "link.add",
          slug: "run-one",
          kind: "blocked-by",
          target: "ready-one",
          reason: "see parent: an-idea",
        }),
        yield* refusal({ type: "record.import", backlog: BACKLOG, archive: ARCHIVE }),
      ],
      [
        "door-closed",
        "door-closed",
        "idea-never-starts",
        "parked",
        "parked",
        "waits-on-something-else",
        "slug-taken",
        "title-reads-as-tag",
        "blocker-cycle",
        "no-such-target",
        "not-a-command",
        "idea-in-flight",
        "reason-reads-as-link",
        "record-not-empty",
      ],
    );
    // A trial import may be wiped and run again, until anything else has changed the record.
    yield* cli({ type: "record.import", backlog: BACKLOG, archive: ARCHIVE, replace: true });
    yield* cli({ type: "task.done", slug: "ready-one" });
    assert.strictEqual(
      yield* refusal({ type: "record.import", backlog: BACKLOG, archive: ARCHIVE, replace: true }),
      "record-in-use",
    );
    const tamper = yield* Effect.exit(sql`UPDATE events SET actor = 'someone else'`);
    assert.strictEqual(tamper._tag, "Failure");
  }).pipe(Effect.provide(record)),
);

it.effect("finishing a task ends its waits and its open question, and the page counts follow", () =>
  Effect.gen(function* () {
    // Late on the record's first day, so the night before is known only from closing dates.
    yield* TestClock.adjust("23 hours");
    yield* imported;
    yield* cli({ type: "task.done", slug: "call-open" });
    yield* cli({ type: "task.done", slug: "later-one" });
    const call = yield* showTask("call-open");
    assert.deepStrictEqual(
      [call?.status, call?.decision, call?.decisions[0]?.state],
      ["done", null, "closed"],
    );
    assert.deepStrictEqual((yield* showTask("later-one"))?.waits, []);
    const view = yield* workView();
    assert.deepStrictEqual(view.counts, { running: 1, ready: 2, waiting: 6, done: 6 });
    // One question is parked, so nothing waits on the user.
    assert.strictEqual(view.health.waitingOnUser.count, 0);
    assert.strictEqual(
      (yield* listDecisions({ state: "open" })).filter((decision) => !decision.parked).length,
      0,
    );
    assert.strictEqual(view.health.readyNotStarted.oldestOpenedOn, "2026-01-04");
    // Each landing is counted once, in tonight's events, not again under today's closing date.
    assert.deepStrictEqual(
      view.health.nights.slice(-2).map((night) => [night.night, night.landed, night.approximate]),
      [
        ["1969-12-31", 0, true],
        ["1970-01-01", 2, false],
      ],
    );
  }).pipe(Effect.provide(record)),
);
