import {
  WORK_SWITCH_STATES,
  WorkExperimentOutcome,
  WorkRepeat,
  WorkTaskKind,
} from "@t3tools/contracts/work";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { DATE_PATTERN, SLUG_PATTERN } from "./backlog/grammar.ts";
import {
  AGENT_KINDS,
  ATTEMPT_OUTCOMES,
  DECISION_MODES,
  LINK_KINDS,
  REPORT_STATES,
  REPORT_WAITS,
  REQUEST_KINDS,
  RESTART_ACTIONS,
  SEAT_WAKES,
  T3_STATES,
  type WorkDoor,
} from "./model.ts";

const Slug = Schema.String.check(Schema.isPattern(SLUG_PATTERN), Schema.isMaxLength(120));
const Day = Schema.String.check(Schema.isPattern(DATE_PATTERN));
/** One line of text with something in it. */
const Line = Schema.String.check(Schema.isPattern(/^\S(?:[^\n\r]*\S)?$/));
const Priority = Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 4 }));
const isRealTime = (time: string) => {
  const at = DateTime.make(time);
  return Option.isSome(at) && DateTime.formatIso(at.value).slice(0, 19) === time.slice(0, 19);
};
/** An instant as T3 writes one, to the millisecond. */
const Instant = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/),
  Schema.makeFilter(
    (time: string) => isRealTime(time) || "a time that is on the calendar and the clock",
  ),
);
/** The old format writes a project inside `(repo: ...)`. */
const ProjectKey = Schema.String.check(Schema.isPattern(/^[^\s()](?:[^\n\r()]*[^\s()])?$/));
// "needs-brief" joins when filing writes briefs; the Markdown way back has no word for it.
const SettableWait = Schema.Literals(["not-before", "external", "no-room"]);

const command = <const Type extends string, const Fields extends Schema.Struct.Fields>(
  type: Type,
  fields: Fields,
) => Schema.Struct({ type: Schema.Literal(type), ...fields });

export const TaskAdd = command("task.add", {
  slug: Slug,
  title: Line,
  kind: WorkTaskKind,
  project: Schema.optional(ProjectKey),
  priority: Schema.optional(Priority),
  notes: Schema.optional(Schema.String),
  blockedBy: Schema.optional(Schema.Array(Slug)),
  openedOn: Schema.optional(Day),
});
export const TaskUpdate = command("task.update", {
  slug: Slug,
  title: Schema.optional(Line),
  kind: Schema.optional(WorkTaskKind),
  project: Schema.optional(Schema.NullOr(ProjectKey)),
  priority: Schema.optional(Schema.NullOr(Priority)),
  notes: Schema.optional(Schema.String),
  appendNotes: Schema.optional(Schema.String),
});
export const TaskStart = command("task.start", { slug: Slug });
export const TaskDone = command("task.done", { slug: Slug, closedOn: Schema.optional(Day) });
export const TaskReopen = command("task.reopen", { slug: Slug });
export const TaskRemove = command("task.remove", { slug: Slug });
export const TaskPark = command("task.park", { slug: Slug, words: Line });
export const TaskUnpark = command("task.unpark", { slug: Slug });
export const LinkAdd = command("link.add", {
  slug: Slug,
  kind: Schema.Literals(LINK_KINDS),
  target: Slug,
  reason: Schema.optional(Line),
});
export const LinkRemove = command("link.remove", {
  slug: Slug,
  kind: Schema.Literals(LINK_KINDS),
  target: Slug,
});
export const WaitSet = command("wait.set", {
  slug: Slug,
  kind: SettableWait,
  reason: Line,
  until: Schema.optional(Day),
});
export const WaitClear = command("wait.clear", { slug: Slug, kind: SettableWait });
export const DecisionAsk = command("decision.ask", {
  slug: Slug,
  question: Line,
  origin: Schema.optional(Slug),
  statusKey: Schema.optional(Schema.Struct({ key: Line, task: Slug })),
  newQuestion: Schema.optional(Line),
  deferUntil: Schema.optional(Day),
});
export const DecisionPutOff = command("decision.putOff", {
  slug: Slug,
  until: Schema.NullOr(Day),
});
export const DecisionAnswer = command("decision.answer", {
  slug: Slug,
  words: Schema.String.check(Schema.isPattern(/\S/)),
  mode: Schema.Literals(DECISION_MODES),
  kind: Schema.optional(Schema.Literals(["words", "evidence"])),
  questionAsked: Schema.optional(Line),
  selected: Schema.optional(Line),
});
export const DecisionClose = command("decision.close", { slug: Slug });
export const RequestOpen = command("request.open", {
  kind: Schema.Literals(REQUEST_KINDS),
  key: Line,
  detail: Line,
  slug: Schema.optional(Slug),
  /** When the seat is woken about it: a promise may have one, a follow-up must. */
  due: Schema.optional(Instant),
});
export const RequestResolve = command("request.resolve", {
  id: Schema.Number.check(Schema.isInt()),
  resolution: Line,
});
export const RecordImport = command("record.import", {
  backlog: Schema.String,
  archive: Schema.String,
  replace: Schema.optional(Schema.Boolean),
  allowLoss: Schema.optional(Schema.Boolean),
});
export const RecordCheck = command("record.check", {});

/** A day of the calendar: the date arithmetic of a schedule needs one that exists. */
const RealDay = Day.check(
  Schema.makeFilter(
    (day: string) => isRealTime(`${day}T00:00:00Z`) || "a day that is on the calendar",
  ),
);
// Left out or blank, these are refused by name: they are rules of the record, not typing mistakes.
const Words = Schema.optional(Schema.String);
const PlannedReview = {
  title: Schema.optional(Line),
  on: RealDay,
  every: Schema.optional(WorkRepeat),
};
const Switches = Schema.Array(
  Schema.Struct({
    path: Line,
    must: Schema.Literals(WORK_SWITCH_STATES),
    /** Exact text in the file, or out of it. Left out: the file itself. */
    text: Schema.optional(Schema.String.check(Schema.isMinLength(1))),
  }),
);

export const ExperimentStart = command("experiment.start", {
  slug: Slug,
  title: Schema.optional(Line),
  project: Schema.optional(ProjectKey),
  notes: Schema.optional(Schema.String),
  now: Line,
  words: Words,
  reviews: Schema.optional(Schema.Array(Schema.Struct({ slug: Slug, ...PlannedReview }))),
  switches: Schema.optional(Switches),
});
export const ExperimentChange = command("experiment.change", {
  slug: Slug,
  title: Schema.optional(Line),
  now: Line,
  words: Words,
  switches: Schema.optional(Switches),
});
export const ExperimentEnd = command("experiment.end", {
  slug: Slug,
  outcome: WorkExperimentOutcome,
  words: Words,
});
export const ReviewAdd = command("review.add", {
  slug: Slug,
  project: Schema.optional(ProjectKey),
  notes: Schema.optional(Schema.String),
  experiment: Schema.optional(Slug),
  ...PlannedReview,
});
export const ReviewRun = command("review.run", {
  slug: Slug,
  found: Line,
  ranOn: Schema.optional(RealDay),
  nextOn: Schema.optional(RealDay),
});
export const ReviewMove = command("review.move", {
  slug: Slug,
  on: Schema.optional(RealDay),
  /** Null makes it happen once. */
  every: Schema.optional(Schema.NullOr(WorkRepeat)),
  reason: Line,
});
export const ReviewEnd = command("review.end", { slug: Slug, words: Words });

/** A T3 thread id, as T3 wrote it. */
const ThreadRef = Schema.String.check(Schema.isPattern(/^\S+$/), Schema.isMaxLength(256));
/** `<slug>#<n>`, as attempt.open names it. */
const AttemptId = Schema.String.check(
  Schema.isPattern(new RegExp(`${SLUG_PATTERN.source.slice(0, -1)}#[1-9][0-9]*$`)),
  Schema.isMaxLength(130),
);
export const AgentRegister = command("agent.register", {
  id: Slug,
  kind: Schema.Literals(AGENT_KINDS),
  threadId: ThreadRef,
  /** Left out: as it was, or `every-start` for a new seat. */
  wakes: Schema.optional(Schema.Literals(SEAT_WAKES)),
});
export const AgentRetire = command("agent.retire", { id: Slug });
export const AttemptOpen = command("attempt.open", { slug: Slug });
export const AttemptBind = command("attempt.bind", { id: AttemptId, threadId: ThreadRef });
export const AttemptClose = command("attempt.close", {
  id: AttemptId,
  outcome: Schema.Literals(ATTEMPT_OUTCOMES),
});
export const AttemptAdopt = command("attempt.adopt", { slug: Slug, threadId: ThreadRef });
export const AttemptLost = command("attempt.lost", { id: AttemptId, detail: Line });
export const RestartItem = Schema.Struct({
  attempt: AttemptId,
  threadId: Schema.NullOr(ThreadRef),
  action: Schema.Literals(RESTART_ACTIONS),
  detail: Schema.optional(Line),
});
export type RestartItem = typeof RestartItem.Type;
export const RestartRecord = command("restart.record", {
  startedAt: Instant,
  requested: Schema.Boolean,
  items: Schema.Array(RestartItem),
});

/** The seat takes a request on, for its current conversation. */
export const RequestClaim = command("request.claim", { id: Schema.Number.check(Schema.isInt()) });
/** The record's timer saw a request's due time pass. */
export const RequestFallDue = command("request.fall-due", {
  id: Schema.Number.check(Schema.isInt()),
  dueAt: Instant,
});
/** T3 names the run that started the conversation now in a thread, the seat's or not. */
export const SeatSession = command("seat.session", {
  threadId: ThreadRef,
  runId: ThreadRef,
});

/** What a worker says of its task, as the report tool takes it. */
export const ReportFields = {
  state: Schema.Literals(REPORT_STATES),
  line: Line.check(Schema.isMaxLength(500)),
  /** The handoff's key, when it waits on a named thing. */
  key: Schema.optional(Line.check(Schema.isMaxLength(120))),
  commit: Schema.optional(Schema.String.check(Schema.isPattern(/^[0-9a-f]{7,40}$/))),
  switchOns: Schema.optional(Line.check(Schema.isMaxLength(500))),
  /** Only while working: on something outside until a time, or on the captain. */
  wait: Schema.optional(
    Schema.Struct({ kind: Schema.Literals(REPORT_WAITS), until: Schema.optional(Instant) }),
  ),
};
/** A worker's report. The host names the thread it came from; the record finds its attempt. */
export const ReportAdd = command("report.add", { threadId: ThreadRef, ...ReportFields });
/**
 * A status line from before the report tool, for an attempt that has no report of its own. The
 * cutover's converter sends it; it goes on 2027-01-04, with its `reports-itself` refusal.
 */
export const ReportImport = command("report.import", {
  attempt: AttemptId,
  at: Instant,
  ...ReportFields,
});
/** What T3 sees of an attempt's thread, from when, and until when it holds. */
export const AttemptObserve = command("attempt.observe", {
  id: AttemptId,
  state: Schema.Literals(T3_STATES),
  since: Instant,
  until: Schema.optional(Instant),
});
/** The record's timer saw nobody hold an attempt for the lapse time since `since`. */
export const AttemptLapse = command("attempt.lapse", { id: AttemptId, since: Instant });

/** The closed list: nothing changes the record except one of these. */
export const WorkCommand = Schema.Union([
  TaskAdd,
  TaskUpdate,
  TaskStart,
  TaskDone,
  TaskReopen,
  TaskRemove,
  TaskPark,
  TaskUnpark,
  LinkAdd,
  LinkRemove,
  WaitSet,
  WaitClear,
  DecisionAsk,
  DecisionPutOff,
  DecisionAnswer,
  DecisionClose,
  RequestOpen,
  RequestResolve,
  RecordImport,
  RecordCheck,
  ExperimentStart,
  ExperimentChange,
  ExperimentEnd,
  ReviewAdd,
  ReviewRun,
  ReviewMove,
  ReviewEnd,
  AgentRegister,
  AgentRetire,
  AttemptOpen,
  AttemptBind,
  AttemptClose,
  AttemptAdopt,
  AttemptLost,
  RestartRecord,
  RequestClaim,
  RequestFallDue,
  SeatSession,
  ReportAdd,
  ReportImport,
  AttemptObserve,
  AttemptLapse,
]);
export type WorkCommand = typeof WorkCommand.Type;
export type WorkCommandType = WorkCommand["type"];
export type WorkCommandOf<Type extends WorkCommandType> = Extract<
  WorkCommand,
  { readonly type: Type }
>;

/** Who sent a command, as the host saw it; never taken from the command itself. */
export interface CommandMeta {
  readonly door: WorkDoor;
  readonly actor: string;
  /** A repeat of a request id returns the first result and changes nothing. */
  readonly requestId: string;
}

/**
 * Which door may send which command. FirstMate's scripts still hold the rules for the user's calls,
 * so until those rules live here only the command line writes; the app reads, and an agent only
 * reports on its own attempt.
 */
const DOOR_COMMANDS: Record<WorkDoor, "all" | ReadonlySet<WorkCommandType>> = {
  cli: "all",
  app: new Set(),
  agent: new Set(["report.add"]),
  // T3's own passes and the record's timer: what a start found, the workers it cannot bring
  // back, the seat's conversations, what each worker's thread is doing, and times as they pass.
  engine: new Set([
    "record.check",
    "attempt.lost",
    "restart.record",
    "seat.session",
    "request.fall-due",
    "attempt.observe",
    "attempt.lapse",
  ]),
};

export const doorAllows = (door: WorkDoor, type: WorkCommandType): boolean => {
  const allowed = DOOR_COMMANDS[door];
  return allowed === "all" || allowed.has(type);
};

export class WorkRefused extends Schema.TaggedError<WorkRefused>()("WorkRefused", {
  /** A short stable name for the rule that refused. */
  rule: Schema.String,
  /** What was wrong and what would pass. */
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const decode = Schema.decodeUnknownEffect(WorkCommand);
const decodeStrictly = Schema.decodeUnknownEffect(WorkCommand, { onExcessProperty: "error" });

// The older commands drop a field they do not know, and scripts may lean on that.
const STRICT_PREFIXES = [
  "experiment.",
  "review.",
  "agent.",
  "attempt.",
  "restart.",
  "seat.",
  "report.",
  "request.claim",
  "request.fall-due",
];
const isStrict = (type: WorkCommandType) =>
  STRICT_PREFIXES.some((prefix) => type.startsWith(prefix));

/** Every door's way from raw input to a command, so a misspelt field is refused at each. */
export const decodeCommand = Effect.fnUntraced(function* (input: unknown) {
  const command = yield* decode(input);
  if (!isStrict(command.type)) return command;
  return yield* decodeStrictly(input).pipe(
    Effect.mapError(
      (error) =>
        new WorkRefused({
          rule: "unknown-field",
          detail: `"${command.type}" has no such field: ${error.message}`,
        }),
    ),
  );
});
