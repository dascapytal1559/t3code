import { WorkTaskKind } from "@t3tools/contracts/work";
import * as Schema from "effect/Schema";

import { DATE_PATTERN, SLUG_PATTERN } from "./backlog/grammar.ts";
import { DECISION_MODES, LINK_KINDS, REQUEST_KINDS, type WorkDoor } from "./model.ts";

const Slug = Schema.String.check(Schema.isPattern(SLUG_PATTERN), Schema.isMaxLength(120));
const Day = Schema.String.check(Schema.isPattern(DATE_PATTERN));
/** One line of text with something in it. */
const Line = Schema.String.check(Schema.isPattern(/^\S(?:[^\n\r]*\S)?$/));
const Priority = Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 4 }));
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
]);
export type WorkCommand = typeof WorkCommand.Type;
export type WorkCommandType = WorkCommand["type"];

/** Who sent a command, as the host saw it; never taken from the command itself. */
export interface CommandMeta {
  readonly door: WorkDoor;
  readonly actor: string;
  /** A repeat of a request id returns the first result and changes nothing. */
  readonly requestId: string;
}

/**
 * Which door may send which command. FirstMate's scripts still hold the rules for the user's calls,
 * so until those rules live here only the command line writes; agents and the app read.
 */
const DOOR_COMMANDS: Record<WorkDoor, "all" | ReadonlySet<WorkCommandType>> = {
  cli: "all",
  app: new Set(),
  agent: new Set(),
  engine: new Set(["record.check"]),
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
