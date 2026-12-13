import {
  WORK_TASK_STATES,
  type WorkExperimentDetail,
  type WorkHealth,
  type WorkReviewDetail,
  type WorkReviewSchedule,
} from "@t3tools/contracts/work";
import { type AttemptListing, listAttempts, listRestarts } from "@t3tools/work-engine/attempts";
import { exportBacklog } from "@t3tools/work-engine/exportBacklog";
import { type CommandMeta, decodeCommand, type WorkCommand } from "@t3tools/work-engine/commands";
import { execute } from "@t3tools/work-engine/Engine";
import { type ImportReport, planImport } from "@t3tools/work-engine/importBacklog";
import { instantText } from "@t3tools/work-engine/model";
import { type AttemptHold, attemptHolds } from "@t3tools/work-engine/reports";
import { type RequestListing, seatDigest } from "@t3tools/work-engine/seat";
import {
  health,
  listDecisions,
  listEvents,
  listRequests,
  listTasks,
  readyTasks,
  showTask,
  type TaskDetail,
  type TaskSummary,
} from "@t3tools/work-engine/queries";
import { WORK_SOCKET_FILE } from "@t3tools/work-client/protocol";
import * as WorkClient from "@t3tools/work-client/WorkClient";
import { WorkSchemaBehindError, WorkSchemaNewerError } from "@t3tools/work-engine/Migrations";
import { type ExperimentListing, listExperiments } from "@t3tools/work-engine/registry";
import type { CommandResult } from "@t3tools/work-engine/tasks";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  homeOf,
  installedCommandOf,
  type LocationFlags,
  locationFlags,
  print,
  report,
  stateDirOf,
  WorkCommandFailed,
} from "./cli.ts";
import * as WorkStore from "./WorkStore.ts";

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const writeFlags = {
  ...locationFlags,
  requestId: Flag.String("request-id").pipe(
    Flag.withDescription(
      "A name for this one change. Sending it again returns the first result and changes nothing, so a retry is safe.",
    ),
    Flag.optional,
  ),
} as const;

interface WriteFlags extends LocationFlags {
  readonly requestId: Option.Option<string>;
}

const withStore = Effect.fn("work.withStore")(function* <A, E>(
  flags: LocationFlags,
  use: (store: WorkStore.WorkStore) => Effect.Effect<A, E>,
) {
  const stateDir = yield* stateDirOf(yield* homeOf(flags.baseDir));
  return yield* WorkStore.open({ stateDir, mode: "read" }).pipe(Effect.flatMap(use), Effect.scoped);
});

const OtherSchema = Schema.Union([WorkSchemaNewerError, WorkSchemaBehindError]);
const isOtherSchema = Schema.is(OtherSchema);
const ASKED_AGAIN = "T3_WORK_ASKED_AGAIN";

/**
 * An update moved the record under this command: it is of the build before, or it ran just ahead
 * of the new one. So the command now installed answers instead, a moment later and only once.
 */
const askAgain = Effect.fn("work.askAgain")(function* (
  flags: LocationFlags,
  error: typeof OtherSchema.Type | WorkClient.WorkProtocolMismatch,
) {
  const fs = yield* FileSystem.FileSystem;
  const installed = yield* installedCommandOf(yield* homeOf(flags.baseDir));
  const asked = yield* Config.String(ASKED_AGAIN).pipe(Config.option);
  if (Option.isSome(asked) || !(yield* fs.exists(installed))) return yield* error;
  yield* Effect.sleep("1 second");
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const code = yield* spawner.exitCode(
    ChildProcess.make(installed, yield* (yield* Stdio.Stdio).args, {
      env: { [ASKED_AGAIN]: "1" },
      extendEnv: true,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    }),
  );
  if (code !== 0) return yield* error;
});

/** For a command that only reads: it goes to the file, and never needs the program. */
const reading =
  (flags: LocationFlags) =>
  <E extends { readonly message: string }, R>(effect: Effect.Effect<void, E, R>) =>
    effect.pipe(
      Effect.catchIf(isOtherSchema, (error) => askAgain(flags, error)),
      report(flags),
    );

/** Runs one of the engine's reads against the file. */
const read = <A>(
  flags: LocationFlags,
  query: Effect.Effect<A, SqlError.SqlError, SqlClient.SqlClient | DateTime.CurrentTimeZone>,
  text: (value: A) => ReadonlyArray<string>,
) =>
  withStore(flags, (store) => store.run(query)).pipe(
    Effect.flatMap((value) => print(flags, value, text)),
    reading(flags),
  );

/**
 * Sends one command to the program, so one process writes and an open page hears of it. With no
 * program there, or in the moment an update takes, this process writes the file itself. The
 * request id makes a command that went both ways land once.
 */
const send = Effect.fn("work.send")(function* (flags: WriteFlags, command: WorkCommand) {
  const path = yield* Path.Path;
  const stateDir = yield* stateDirOf(yield* homeOf(flags.baseDir));
  const requestId = Option.isSome(flags.requestId)
    ? flags.requestId.value
    : `cli-${yield* Clock.currentTimeMillis}-${yield* Random.nextIntBetween(0, 0x7fffffff)}`;
  const meta: CommandMeta = { door: "cli", actor: "t3-work", requestId };
  const direct = WorkStore.open({ stateDir, mode: "write" }).pipe(
    Effect.flatMap((store) => store.run(execute(command, meta))),
    Effect.scoped,
  );
  return yield* WorkClient.call(path.join(stateDir, WORK_SOCKET_FILE), (client) =>
    client.execute({ command, ...meta }),
  ).pipe(
    Effect.catchTags({ WorkProgramAway: () => direct }),
    // The new build has the record and is about to answer.
    Effect.retry({
      while: (error) => error._tag === "WorkSchemaNewerError",
      schedule: Schedule.spaced("1 second").pipe(Schedule.upTo({ times: 1 })),
    }),
  );
});

const write = (
  flags: WriteFlags,
  command: WorkCommand,
  text: (result: CommandResult) => ReadonlyArray<string> = () => [],
) =>
  send(flags, command).pipe(
    Effect.flatMap((result) =>
      print(flags, result, () => [
        result.replayed === true
          ? `${command.type}: this request had already run; nothing changed.`
          : `${command.type}: done.`,
        ...text(result),
      ]),
    ),
    Effect.catchTags({ WorkProtocolMismatch: (error) => askAgain(flags, error) }),
  );

const reasonsText = (task: TaskSummary) =>
  task.reasons.length === 0
    ? ""
    : ` (${task.reasons
        .map((reason) =>
          reason.until === null ? reason.kind : `${reason.kind} until ${reason.until}`,
        )
        .join(", ")})`;

const lateText = (schedule: WorkReviewSchedule | undefined) =>
  schedule?.state === "late" ? ` (late since ${schedule.nextOn})` : "";

const taskLine = (task: TaskSummary) =>
  `${task.status.padEnd(7)}  ${task.slug}${reasonsText(task)}${lateText(task.schedule)}  ${task.title}${task.now === undefined ? "" : `. Now: ${task.now}`}`;

const taskLines = (tasks: ReadonlyArray<TaskSummary>) =>
  tasks.length === 0 ? ["Nothing."] : tasks.map(taskLine);

const everyText = ({ every }: WorkReviewSchedule) =>
  every === null
    ? "once"
    : every.count === 1
      ? `every ${every.unit}`
      : `every ${every.count} ${every.unit}s`;

const dueText = (schedule: WorkReviewSchedule) =>
  ({
    planned: `due ${schedule.nextOn}`,
    due: "due today",
    late: `LATE since ${schedule.nextOn}`,
    "set-aside": "set aside",
    closed: "closed",
  })[schedule.state];

const scheduleText = (schedule: WorkReviewSchedule) =>
  `${everyText(schedule)}, ${dueText(schedule)}${schedule.lastRanOn === null ? "" : `; last ${schedule.lastRanOn}: ${schedule.lastFound}`}`;

/** An instant of the record as the reader's clock shows it. */
const localTime = (at: string) =>
  DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(at, { timeZone: DateTime.zoneMakeLocal() }))
    .slice(0, 16)
    .replace("T", " ");

const experimentFacts = (experiment: WorkExperimentDetail) => [
  experiment.state === "on"
    ? `  now, since ${localTime(experiment.since)}: ${experiment.now}`
    : `  ended ${localTime(experiment.endedAt ?? experiment.since)}, ${experiment.outcome}; until then: ${experiment.now}`,
  ...experiment.switches.map(
    (row) =>
      `  switch ${row.path} ${row.must}${row.text === null ? "" : `: ${row.text.split("\n")[0]}`}`,
  ),
  ...experiment.reviews.map((review) => `  review ${review.slug}: ${scheduleText(review)}`),
];

const experimentHistory = (experiment: WorkExperimentDetail) => [
  `  their words: ${experiment.words}`,
  ...(experiment.endWords === null ? [] : [`  their words on ending it: ${experiment.endWords}`]),
  ...experiment.history.map(
    (term) => `  before, from ${localTime(term.from)} to ${localTime(term.to)}: ${term.now}`,
  ),
];

const reviewFacts = (review: WorkReviewDetail) => [
  `  ${everyText(review)}, ${dueText(review)}${review.experiment === null ? "" : `; judges ${review.experiment}`}`,
  ...(review.endWords === null ? [] : [`  stopped: ${review.endWords}`]),
  ...review.runs.map(
    (run) =>
      `  ran ${run.ranOn} (${run.plannedOn === null ? "an extra look" : `owed ${run.plannedOn}`}): ${run.found}`,
  ),
];

const experimentLines = ({ experiments, reviews }: ExperimentListing): ReadonlyArray<string> => {
  const group = (title: string, lines: ReadonlyArray<string>) =>
    lines.length === 0 ? [] : [`${title}:`, ...lines];
  const inState = (state: WorkExperimentDetail["state"]) =>
    experiments.flatMap((experiment) =>
      experiment.state === state
        ? [`${experiment.slug}: ${experiment.title}`, ...experimentFacts(experiment)]
        : [],
    );
  const lines = [
    ...group("Experiments that are on", inState("on")),
    ...group("Experiments that ended", inState("ended")),
    ...group(
      "Reviews that stand alone",
      reviews.map((review) => `  ${review.slug}: ${scheduleText(review)}`),
    ),
  ];
  return lines.length === 0 ? ["Nothing."] : lines;
};

const detailLines = (task: TaskDetail | undefined): ReadonlyArray<string> => {
  if (task === undefined) return ["No task has that name."];
  const facts = [
    task.kind,
    task.project === null ? null : `project ${task.project}`,
    task.priority === null ? null : `priority ${task.priority}`,
    task.openedOn === null ? null : `opened ${task.openedOn}`,
    task.closedOn === null ? null : `closed ${task.closedOn}`,
  ].filter((fact) => fact !== null);
  return [
    `${task.slug}: ${task.title}`,
    `${task.status}${reasonsText(task)}; ${facts.join(", ")}`,
    ...task.reasons.flatMap((reason) =>
      reason.detail === "" ? [] : [`  ${reason.kind}: ${reason.detail}`],
    ),
    ...(task.experiment === undefined
      ? []
      : [...experimentFacts(task.experiment), ...experimentHistory(task.experiment)]),
    ...(task.review === undefined ? [] : reviewFacts(task.review)),
    ...task.links.map(
      (link) =>
        `  ${link.kind} ${link.target} (${link.targetState ?? "not in the record"})${link.reason === null ? "" : `: ${link.reason}`}`,
    ),
    ...task.decisions.map(
      (decision) =>
        `  question ${decision.id}, ${decision.state}${decision.askedAt === null ? "" : `, asked ${decision.askedAt}`}${decision.answeredAt === null ? "" : `, answered ${decision.answeredAt}`}`,
    ),
    ...(task.notes === "" ? [] : ["", task.notes]),
  ];
};

const ageText = (since: string | null) => (since === null ? "none" : `oldest from ${since}`);

const healthLines = (value: WorkHealth) => [
  `Ready and not started: ${value.readyNotStarted.count} (${ageText(value.readyNotStarted.oldestOpenedOn)})`,
  `Questions waiting on the user: ${value.waitingOnUser.count} (${ageText(value.waitingOnUser.oldestAskedAt)}${value.waitingOnUser.undated === 0 ? "" : `; ${value.waitingOnUser.undated} with no time recorded`})`,
  "Nights (started, landed):",
  ...value.nights.map(
    (night) =>
      `  ${night.night}  ${night.started ?? "-"}  ${night.landed}${night.approximate ? "  (from closing dates)" : ""}`,
  ),
];

const importLines = (result: ImportReport): ReadonlyArray<string> => [
  `Tasks: ${result.tasks.in_flight} in flight, ${result.tasks.queued} queued, ${result.tasks.done} done.`,
  `Questions: ${result.decisions.open} open, ${result.decisions.answered} answered, ${result.decisions.closed} closed.`,
  `Waits: ${
    Object.entries(result.waits)
      .map(([kind, count]) => `${kind} ${count}`)
      .join(", ") || "none"
  }.`,
  `Links: ${result.links}${result.linksToNowhere.length === 0 ? "" : `; ${result.linksToNowhere.length} point at nothing in either file: ${result.linksToNowhere.join(", ")}`}.`,
  `Kept whole as text: ${result.keptAsText.length}${result.keptAsText.length === 0 ? "" : ` (${result.keptAsText.join(", ")})`}.`,
  `Answers whose end is a best reading: ${result.unverifiedAnswers}.`,
  ...result.unkept.map((line) => `Would not come back exactly: ${line}`),
  ...result.refused.map((line) => `Cannot be held: ${line}`),
];

const slugArgument = Argument.String("slug").pipe(Argument.withDescription("The task's name."));

const limitFlag = (fallback: number, description = "How many to print at most.") =>
  Flag.Int("limit").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))),
    Flag.withDescription(description),
    Flag.withDefault(fallback),
  );

const listCommand = Command.make("list", {
  ...locationFlags,
  state: Flag.Literals("state", WORK_TASK_STATES).pipe(
    Flag.withDescription("Only tasks in this state. Repeat for more. Default: every open task."),
    Flag.atLeast(0),
  ),
  notes: Flag.Boolean("notes").pipe(
    Flag.withDescription("Include each task's notes (JSON only)."),
    Flag.withDefault(false),
  ),
  limit: limitFlag(50, "How many done tasks to print at most. Open tasks are always all printed."),
}).pipe(
  Command.withDescription("List tasks in the record's order; done ones newest first."),
  Command.withHandler((flags) =>
    read(
      flags,
      listTasks({
        ...(flags.state.length === 0 ? {} : { states: flags.state }),
        notes: flags.notes,
        limit: flags.limit,
      }),
      taskLines,
    ),
  ),
);

const readyCommand = Command.make("ready", locationFlags).pipe(
  Command.withDescription("List queued tasks with nothing in their way, most urgent first."),
  Command.withHandler((flags) => read(flags, readyTasks(), taskLines)),
);

const showCommand = Command.make("show", { ...locationFlags, slug: slugArgument }).pipe(
  Command.withDescription("Show one task in full: its notes, links, waits and every question."),
  Command.withHandler((flags) =>
    read(flags, showTask(flags.slug).pipe(Effect.map((task) => task ?? null)), (task) =>
      detailLines(task ?? undefined),
    ),
  ),
);

const decisionsCommand = Command.make("decisions", {
  ...locationFlags,
  state: Flag.Literals("state", ["open", "answered", "closed"]).pipe(
    Flag.withDescription("Only questions in this state."),
    Flag.optional,
  ),
  limit: limitFlag(100),
}).pipe(
  Command.withDescription("List the questions put to the user, newest first."),
  Command.withHandler((flags) =>
    read(
      flags,
      listDecisions({
        ...Option.match(flags.state, { onNone: () => ({}), onSome: (state) => ({ state }) }),
        limit: flags.limit,
      }),
      (decisions) =>
        decisions.length === 0
          ? ["Nothing."]
          : decisions.map(
              (decision) =>
                `${decision.state.padEnd(8)}  ${decision.slug}${decision.parked ? " (set aside)" : ""}  ${decision.answeredAt ?? decision.askedAt ?? "no time recorded"}  ${(decision.question ?? "").split("\n")[0]}`,
            ),
    ),
  ),
);

const experimentsCommand = Command.make("experiments", {
  ...locationFlags,
  all: Flag.Boolean("all").pipe(
    Flag.withDescription("Include the finished ones."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "List the experiments that are on, what each one holds true now, and every review owed: when it is due, how often, what it last found, and whether it is late.",
  ),
  Command.withHandler((flags) => read(flags, listExperiments({ all: flags.all }), experimentLines)),
);

const requestsCommand = Command.make("requests", {
  ...locationFlags,
  all: Flag.Boolean("all").pipe(
    Flag.withDescription("Include resolved requests."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("List what the record is asking someone to fix."),
  Command.withHandler((flags) =>
    read(flags, listRequests({ open: !flags.all }), (requests) =>
      requests.length === 0
        ? ["Nothing."]
        : requests.map(
            (request) =>
              `${request.id}  ${request.resolved_at === null ? "open" : "resolved"}  ${request.key}  ${request.detail}`,
          ),
    ),
  ),
);

type HeldListing = AttemptListing & Partial<Pick<AttemptHold, "hold" | "report">>;

/** Who holds an open attempt, and what its worker last said. */
const heldLine = ({ hold, report }: HeldListing) =>
  hold === undefined
    ? ""
    : `\n    ${hold.holder === "nobody" ? "nobody holds it" : `${hold.holder} holds it`} (${hold.reason}) since ${hold.since}${hold.until === null ? "" : ` until ${hold.until}`}${report == null ? "" : `; last report ${report.at}, ${report.state}: ${report.line}`}`;

const attemptLines = (attempts: ReadonlyArray<HeldListing>) => {
  const width = Math.max(0, ...attempts.map((attempt) => attempt.id.length));
  return attempts.map(
    (attempt) =>
      `${attempt.id.padEnd(width)}  ${(attempt.outcome ?? "open").padEnd(9)}  ${attempt.threadId ?? "not launched"}  opened ${attempt.openedAt}${attempt.closedAt === null ? "" : `, closed ${attempt.closedAt}`}${heldLine(attempt)}`,
  );
};

/** Attempts with who holds each one still open. */
const heldAttempts = (options: { readonly all: boolean; readonly limit: number }) =>
  Effect.all([listAttempts(options), attemptHolds()]).pipe(
    Effect.map(([attempts, holds]) =>
      attempts.map((attempt): HeldListing => {
        const held = holds.find((row) => row.id === attempt.id);
        return held === undefined ? attempt : { ...attempt, hold: held.hold, report: held.report };
      }),
    ),
  );

const attemptsCommand = Command.make("attempts", {
  ...locationFlags,
  all: Flag.Boolean("all").pipe(
    Flag.withDescription("Include the attempts that ended, newest first after the open ones."),
    Flag.withDefault(false),
  ),
  limit: limitFlag(200),
}).pipe(
  Command.withDescription(
    "List workers' attempts: one try at a task by one agent in one T3 thread.",
  ),
  Command.withHandler((flags) =>
    read(flags, heldAttempts({ all: flags.all, limit: flags.limit }), (attempts) =>
      attempts.length === 0 ? ["Nothing."] : attemptLines(attempts),
    ),
  ),
);

const restartsCommand = Command.make("restarts", { ...locationFlags, limit: limitFlag(10) }).pipe(
  Command.withDescription(
    "List the T3 server starts the record checked its workers at, newest first, with what it did for each worker it did not leave alone.",
  ),
  Command.withHandler((flags) =>
    read(flags, listRestarts({ limit: flags.limit }), (restarts) =>
      restarts.length === 0
        ? ["Nothing."]
        : restarts.flatMap((restart) => [
            `${restart.startedAt}${restart.requested ? " (requested)" : ""}: ${restart.items.length === 0 ? "every worker left alone" : `${restart.items.length} noted`}`,
            ...restart.items.map(
              (item) =>
                `  ${item.attempt}  ${item.action}${item.detail === undefined ? "" : `: ${item.detail}`}`,
            ),
          ]),
    ),
  ),
);

const requestLine = (request: RequestListing) =>
  `${request.id}  ${request.kind}  ${request.key}  ${request.detail}${request.dueAt === null ? "" : ` (due ${request.dueAt})`}${request.claimedAt === null ? "" : ` (taken on ${request.claimedAt})`}`;

const section = (title: string, lines: ReadonlyArray<string>) =>
  lines.length === 0 ? [] : [title, ...lines.map((line) => `  ${line}`)];

const seatCommand = Command.make("seat", locationFlags).pipe(
  Command.withDescription(
    "Show what a new session of the coordinator starts from: its seat, the requests it owes, its workers and the last restart.",
  ),
  Command.withHandler((flags) =>
    read(flags, seatDigest(), (digest) => [
      digest.seat === null
        ? "No seat is registered."
        : `Seat: ${digest.seat.id}, thread ${digest.seat.threadId}, conversation ${digest.seat.generation}, wakes ${digest.seat.wakes === "every-start" ? "at every start" : "only when needed"}`,
      ...section(
        "Taken on by an older conversation, so nobody holds them:",
        digest.unclaimed.map(requestLine),
      ),
      ...section("Due:", digest.due.map(requestLine)),
      ...section("Open:", digest.open.map(requestLine)),
      `Open attempts: ${digest.attempts.length}`,
      ...attemptLines(digest.attempts).map((line, index) => {
        const found = digest.attempts[index]?.lastRestart;
        return `  ${line}${found == null ? "" : `  (last start: ${found.action})`}`;
      }),
      digest.lastRestart === null
        ? "No server start recorded."
        : `Last start ${digest.lastRestart.startedAt}: ${digest.lastRestart.items.length === 0 ? "every worker left alone" : `${digest.lastRestart.items.length} noted`}`,
    ]),
  ),
);

const eventsCommand = Command.make("events", {
  ...locationFlags,
  command: Flag.String("command").pipe(
    Flag.withDescription("Only this command, such as task.start."),
    Flag.optional,
  ),
  limit: limitFlag(50),
}).pipe(
  Command.withDescription("List the record's history, newest first."),
  Command.withHandler((flags) =>
    read(
      flags,
      listEvents({
        ...Option.match(flags.command, { onNone: () => ({}), onSome: (command) => ({ command }) }),
        limit: flags.limit,
      }),
      (events) =>
        events.length === 0
          ? ["Nothing."]
          : events.map(
              (event) =>
                `${event.seq}  ${event.at}  ${event.door}  ${event.command}  ${event.request_id}`,
            ),
    ),
  ),
);

const healthCommand = Command.make("health", locationFlags).pipe(
  Command.withDescription(
    "Print the three health numbers: ready work nothing has started, the oldest question waiting on the user, and work started and landed per night.",
  ),
  Command.withHandler((flags) => read(flags, health(), healthLines)),
);

const readStdin = Stdio.Stdio.pipe(
  Effect.flatMap((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)),
  Effect.mapError(
    (cause) => new WorkCommandFailed({ detail: "Could not read the command from stdin.", cause }),
  ),
);

const doCommand = Command.make("do", {
  ...writeFlags,
  command: Argument.String("command").pipe(
    Argument.withDescription(
      'One command as JSON, such as \'{"type":"task.start","slug":"fix-login"}\', or - to read it from stdin.',
    ),
  ),
}).pipe(
  Command.withDescription(
    "Run one command from the record's closed list. A refused command says which rule refused it and exits 2.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const text = flags.command === "-" ? yield* readStdin : flags.command;
      const command = yield* decodeJson(text).pipe(
        Effect.flatMap(decodeCommand),
        Effect.catchTags({
          SchemaError: (error) =>
            Effect.fail(
              new WorkCommandFailed({
                detail: `That is not a command the record knows: ${error.message}`,
              }),
            ),
        }),
      );
      return yield* write(flags, command, (result) =>
        typeof result.nextOn === "string" ? [`Next due ${result.nextOn}.`] : [],
      );
    }).pipe(report(flags)),
  ),
);

/** The verbs that need nothing but a task's name, so a person can type them. */
const slugVerbs = [
  ["start", "task.start", "Start a queued task."],
  ["done", "task.done", "Close a task as finished today."],
  ["reopen", "task.reopen", "Reopen the task of this name that closed last."],
  ["remove", "task.remove", "Remove a task added by mistake. Its history is kept."],
  ["unpark", "task.unpark", "Take a task back off the set-aside pile."],
  ["close-question", "decision.close", "Close a task's open question without an answer."],
] as const;

const slugCommands = slugVerbs.map(([name, type, description]) =>
  Command.make(name, { ...writeFlags, slug: slugArgument }).pipe(
    Command.withDescription(description),
    Command.withHandler((flags) => write(flags, { type, slug: flags.slug }).pipe(report(flags))),
  ),
);

const readFile = (path: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readFileString(path)),
    Effect.mapError((cause) => new WorkCommandFailed({ detail: `Could not read ${path}.`, cause })),
  );

const importCommand = Command.make("import", {
  ...writeFlags,
  backlog: Flag.String("backlog").pipe(Flag.withDescription("Path of backlog.md.")),
  archive: Flag.String("archive").pipe(
    Flag.withDescription("Path of done-archive.md, if there is one."),
    Flag.optional,
  ),
  replace: Flag.Boolean("replace").pipe(
    Flag.withDescription(
      "Replace a record a previous import filled. Refused once any other command has changed it.",
    ),
    Flag.withDefault(false),
  ),
  allowLoss: Flag.Boolean("allow-loss").pipe(
    Flag.withDescription("Import even though some text would not export back exactly."),
    Flag.withDefault(false),
  ),
  dryRun: Flag.Boolean("dry-run").pipe(
    Flag.withDescription("Say what the import would hold, and change nothing."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Fill an empty record from a Markdown backlog and its archive. It checks first that every item would export back exactly as written.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const backlog = yield* readFile(flags.backlog);
      const archive = Option.isSome(flags.archive) ? yield* readFile(flags.archive.value) : "";
      if (flags.dryRun) {
        const plan = planImport(backlog, archive, instantText(yield* Clock.currentTimeMillis));
        return yield* print(flags, plan.report, (planned) => [
          "Dry run: nothing was changed.",
          ...importLines(planned),
        ]);
      }
      return yield* write(
        flags,
        {
          type: "record.import",
          backlog,
          archive,
          ...(flags.replace ? { replace: true } : {}),
          ...(flags.allowLoss ? { allowLoss: true } : {}),
        },
        (result) => importLines(result as unknown as ImportReport),
      );
    }).pipe(report(flags)),
  ),
);

const exportCommand = Command.make("export", {
  ...locationFlags,
  to: Flag.String("to").pipe(
    Flag.withDescription("Folder to write backlog.md and done-archive.md into."),
  ),
  overwrite: Flag.Boolean("overwrite").pipe(
    Flag.withDescription("Replace files of those names that are already there."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    "Write the record out as a Markdown backlog and its archive: the way back to files.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const files = yield* withStore(flags, (store) => store.run(exportBacklog()));
      const targets = [
        { name: "backlog.md", text: files.backlog },
        { name: "done-archive.md", text: files.archive },
      ].map((file) => ({ ...file, path: path.resolve(flags.to, file.name) }));
      if (!flags.overwrite) {
        for (const target of targets) {
          if (yield* fs.exists(target.path)) {
            return yield* new WorkCommandFailed({
              detail: `${target.path} is already there. Nothing was written. Pass --overwrite to replace it.`,
            });
          }
        }
      }
      yield* fs.makeDirectory(path.resolve(flags.to), { recursive: true });
      for (const target of targets) yield* fs.writeFileString(target.path, target.text);
      return yield* print(flags, { written: targets.map((target) => target.path) }, (result) =>
        result.written.map((file) => `Wrote ${file}`),
      );
    }).pipe(report(flags)),
  ),
);

const checkCommand = Command.make("check", writeFlags).pipe(
  Command.withDescription(
    "Check the record against its rules now, as happens once a night. What it finds is listed by `t3-work requests`.",
  ),
  Command.withHandler((flags) =>
    write(flags, { type: "record.check" }, (result) => [
      `${result.findings} found; ${result.opened} new, ${result.cleared} cleared.`,
    ]).pipe(report(flags)),
  ),
);

const backupCommand = Command.make("backup", locationFlags).pipe(
  Command.withDescription("Write a whole copy of the record beside it now."),
  Command.withHandler((flags) =>
    withStore(
      flags,
      Effect.fnUntraced(function* (store) {
        if (!store.onDisk) {
          return yield* new WorkCommandFailed({ detail: "There is no record to back up yet." });
        }
        return yield* store.backup("manual");
      }),
    ).pipe(
      Effect.flatMap((path) => print(flags, { path }, (result) => [`Backed up to ${result.path}`])),
      report(flags),
    ),
  ),
);

/** Everything `t3-work` can do with the record itself. */
export const recordCommands = [
  listCommand,
  readyCommand,
  showCommand,
  decisionsCommand,
  experimentsCommand,
  requestsCommand,
  attemptsCommand,
  restartsCommand,
  seatCommand,
  eventsCommand,
  healthCommand,
  doCommand,
  ...slugCommands,
  importCommand,
  exportCommand,
  checkCommand,
  backupCommand,
] as const;
