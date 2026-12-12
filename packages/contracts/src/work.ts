import * as Schema from "effect/Schema";

/**
 * Fork: the work record's closed lists and the read-only Work page's data. The record itself
 * and its commands live in `@t3tools/work-engine`.
 */
export const WORK_TASK_KINDS = [
  "ship",
  "scout",
  "task",
  "idea",
  "docs",
  "captain",
  "ops",
  "decision",
  "experiment",
  "review",
] as const;
export const WorkTaskKind = Schema.Literals(WORK_TASK_KINDS);
export type WorkTaskKind = typeof WorkTaskKind.Type;

export const WORK_TASK_STATES = ["queued", "in_flight", "done"] as const;
export const WorkTaskState = Schema.Literals(WORK_TASK_STATES);
export type WorkTaskState = typeof WorkTaskState.Type;

/** Waits a command sets. Waiting on the user and blocked are computed, never set. */
export const WORK_WAIT_KINDS = [
  "parked",
  "not-before",
  "external",
  "no-room",
  "needs-brief",
] as const;
export const WorkWaitKind = Schema.Literals(WORK_WAIT_KINDS);
export type WorkWaitKind = typeof WorkWaitKind.Type;

/** Every named reason an open task is not moving. */
const WORK_REASON_KINDS = ["decision", "blocked", "idea", ...WORK_WAIT_KINDS] as const;
export const WorkReasonKind = Schema.Literals(WORK_REASON_KINDS);
export type WorkReasonKind = typeof WorkReasonKind.Type;

export const WorkReason = Schema.Struct({
  kind: WorkReasonKind,
  detail: Schema.String,
  /** When the wait began, as an instant or a date; null when the record never knew. */
  since: Schema.NullOr(Schema.String),
  until: Schema.NullOr(Schema.String),
  /** A dated wait whose date has come: someone must clear it. */
  due: Schema.Boolean,
});
export type WorkReason = typeof WorkReason.Type;

/**
 * Running: started, nothing in its way. Ready: not started, nothing in its way. Waiting: at
 * least one named reason, started or not.
 */
export const WorkItemStatus = Schema.Literals(["running", "ready", "waiting"]);
export type WorkItemStatus = typeof WorkItemStatus.Type;

export const WorkItem = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  kind: Schema.NullOr(WorkTaskKind),
  project: Schema.NullOr(Schema.String),
  status: WorkItemStatus,
  priority: Schema.NullOr(Schema.Number),
  openedOn: Schema.NullOr(Schema.String),
  reasons: Schema.Array(WorkReason),
});
export type WorkItem = typeof WorkItem.Type;

export const WorkNight = Schema.Struct({
  /** The date the night began on, in the record's time zone. */
  night: Schema.String,
  /** Null before the record's first command: nothing recorded starts then. */
  started: Schema.NullOr(Schema.Number),
  landed: Schema.Number,
  /** Counted from closing dates, which cover the whole day after the night. */
  approximate: Schema.Boolean,
});
export type WorkNight = typeof WorkNight.Type;

export const WorkHealth = Schema.Struct({
  readyNotStarted: Schema.Struct({
    count: Schema.Number,
    oldestOpenedOn: Schema.NullOr(Schema.String),
  }),
  waitingOnUser: Schema.Struct({
    count: Schema.Number,
    oldestAskedAt: Schema.NullOr(Schema.String),
    /** Asks with no recorded time, left out of the oldest. */
    undated: Schema.Number,
  }),
  nights: Schema.Array(WorkNight),
});
export type WorkHealth = typeof WorkHealth.Type;

export const WorkFinding = Schema.Struct({
  rule: Schema.String,
  slug: Schema.NullOr(Schema.String),
  detail: Schema.String,
});
export type WorkFinding = typeof WorkFinding.Type;

export const WorkView = Schema.Struct({
  generatedAt: Schema.String,
  timeZone: Schema.String,
  today: Schema.String,
  health: WorkHealth,
  counts: Schema.Struct({
    running: Schema.Number,
    ready: Schema.Number,
    waiting: Schema.Number,
    done: Schema.Number,
  }),
  items: Schema.Array(WorkItem),
  check: Schema.Struct({
    lastCheckedAt: Schema.NullOr(Schema.String),
    findings: Schema.Array(WorkFinding),
  }),
});
export type WorkView = typeof WorkView.Type;

/** What an open Work page shows: the newest view it has been sent, and why that may be old. */
export const WorkPageData = Schema.Struct({
  /** Null until this page has been sent one. */
  view: Schema.NullOr(WorkView),
  /** Null while the record answers. */
  problem: Schema.NullOr(
    Schema.Struct({
      /** Nothing answers: the record's program is stopped, or not installed on this computer. */
      away: Schema.Boolean,
      detail: Schema.String,
    }),
  ),
});
export type WorkPageData = typeof WorkPageData.Type;

export class WorkReadError extends Schema.TaggedError<WorkReadError>()("WorkReadError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return `The work record could not be read: ${this.detail}`;
  }
}

export const WORK_EXPERIMENT_OUTCOMES = ["adopted", "dropped", "replaced"] as const;
export const WorkExperimentOutcome = Schema.Literals(WORK_EXPERIMENT_OUTCOMES);
export type WorkExperimentOutcome = typeof WorkExperimentOutcome.Type;

export const WORK_SWITCH_STATES = ["present", "absent"] as const;

/** A file an experiment holds a certain way while it is on. */
export const WorkSwitch = Schema.Struct({
  path: Schema.String,
  must: Schema.Literals(WORK_SWITCH_STATES),
  /** The exact text that must be in the file or out of it; null means the file itself. */
  text: Schema.NullOr(Schema.String),
});
export type WorkSwitch = typeof WorkSwitch.Type;

export const WORK_REPEAT_UNITS = ["day", "week", "month"] as const;
export const WorkRepeat = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 366 })),
  unit: Schema.Literals(WORK_REPEAT_UNITS),
});
export type WorkRepeat = typeof WorkRepeat.Type;

/**
 * Computed from the date, never stored, so a review nobody ran turns late by itself. Late: the
 * day it was due has ended and nothing it found is recorded.
 */
export const WorkReviewState = Schema.Literals(["planned", "due", "late", "set-aside", "closed"]);
export type WorkReviewState = typeof WorkReviewState.Type;

/** When a review is next due and what it last found. */
export const WorkReviewSchedule = Schema.Struct({
  /** The experiment it judges; null for a review that stands alone. */
  experiment: Schema.NullOr(Schema.String),
  state: WorkReviewState,
  /** Null for a review that happens once. */
  every: Schema.NullOr(WorkRepeat),
  /** Null once it is closed. */
  nextOn: Schema.NullOr(Schema.String),
  lastRanOn: Schema.NullOr(Schema.String),
  lastFound: Schema.NullOr(Schema.String),
});
export type WorkReviewSchedule = typeof WorkReviewSchedule.Type;

export const WorkReview = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  ...WorkReviewSchedule.fields,
});
export type WorkReview = typeof WorkReview.Type;

export const WorkReviewDetail = Schema.Struct({
  ...WorkReviewSchedule.fields,
  /** The user's words that stopped it, when it was stopped without a finding. */
  endWords: Schema.NullOr(Schema.String),
  /** Every time it ran, newest first. */
  runs: Schema.Array(
    Schema.Struct({
      /** The day it was owed; null for an extra look before its day. */
      plannedOn: Schema.NullOr(Schema.String),
      ranOn: Schema.String,
      found: Schema.String,
    }),
  ),
});
export type WorkReviewDetail = typeof WorkReviewDetail.Type;

export const WorkExperimentDetail = Schema.Struct({
  state: Schema.Literals(["on", "ended"]),
  /** One line: what is true now, or what was true when it ended. */
  now: Schema.String,
  /** The user's words for that line. */
  words: Schema.String,
  /** When that line began to hold. */
  since: Schema.String,
  startedAt: Schema.String,
  endedAt: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(WorkExperimentOutcome),
  endWords: Schema.NullOr(Schema.String),
  switches: Schema.Array(WorkSwitch),
  reviews: Schema.Array(WorkReview),
  /** What was true before, newest first. */
  history: Schema.Array(
    Schema.Struct({
      now: Schema.String,
      words: Schema.String,
      from: Schema.String,
      to: Schema.String,
    }),
  ),
});
export type WorkExperimentDetail = typeof WorkExperimentDetail.Type;

export const WorkExperiment = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  project: Schema.NullOr(Schema.String),
  ...WorkExperimentDetail.fields,
});
export type WorkExperiment = typeof WorkExperiment.Type;

/** One task in full, as the agent tool `t3_work_read` returns it. */
export const WorkTaskDetail = Schema.Struct({
  ...WorkItem.fields,
  status: Schema.Literals([...WorkItemStatus.literals, "done"]),
  state: WorkTaskState,
  closedOn: Schema.NullOr(Schema.String),
  notes: Schema.String,
  links: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      target: Schema.String,
      /** Null when the target is not in the record. */
      targetState: Schema.NullOr(WorkTaskState),
      reason: Schema.NullOr(Schema.String),
    }),
  ),
  /** Every question the task has carried, oldest first. */
  questions: Schema.Array(
    Schema.Struct({
      state: Schema.Literals(["open", "answered", "closed"]),
      question: Schema.NullOr(Schema.String),
      askedAt: Schema.NullOr(Schema.String),
      answer: Schema.NullOr(Schema.String),
      answeredAt: Schema.NullOr(Schema.String),
    }),
  ),
  /** On a task of kind `experiment` only. */
  experiment: Schema.optional(WorkExperimentDetail),
  /** On a task of kind `review` only. */
  review: Schema.optional(WorkReviewDetail),
});
export type WorkTaskDetail = typeof WorkTaskDetail.Type;

/** What `t3_work_read` returns: the one field its `view` asked for. */
export const WorkReadResult = Schema.Struct({
  summary: Schema.optional(
    Schema.Struct({
      health: WorkHealth,
      counts: WorkView.fields.counts,
      check: WorkView.fields.check,
    }),
  ),
  items: Schema.optional(Schema.Array(WorkItem)),
  /** How many items matched before `limit` cut the list. */
  total: Schema.optional(Schema.Number),
  /** Null when no task has that name. */
  task: Schema.optional(Schema.NullOr(WorkTaskDetail)),
});
export type WorkReadResult = typeof WorkReadResult.Type;

/** What a worker hears back from `t3_work_report`. */
export const WorkReportResult = Schema.Struct({
  /** The worker's attempt at its task, as the record names it. */
  attempt: Schema.String,
  /** False when the record already had this report. */
  recorded: Schema.Boolean,
  /** The request it opened for firstmate, when it asks for something. */
  request: Schema.optional(Schema.Number),
  message: Schema.String,
});
export type WorkReportResult = typeof WorkReportResult.Type;
