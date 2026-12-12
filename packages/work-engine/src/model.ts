import type {
  WorkExperimentOutcome,
  WorkRepeat,
  WorkSwitch,
  WorkTaskKind,
  WorkTaskState,
  WorkWaitKind,
} from "@t3tools/contracts/work";
import * as DateTime from "effect/DateTime";

export const LINK_KINDS = ["blocked-by", "parent", "discovered-from"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** How an answer was recorded: it released the work, closed it, or a status key settled it. */
export const DECISION_MODES = ["answered", "released", "key-released", "key-closed"] as const;
export type DecisionMode = (typeof DECISION_MODES)[number];

/**
 * `attempt-lost`: a worker's thread the record cannot bring back by itself. `promise`: something
 * firstmate said it would do, keyed by a short name. `follow-up`: a check firstmate set itself
 * for a time.
 */
export const REQUEST_KINDS = ["invariant", "attempt-lost", "promise", "follow-up"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** The agents the record knows by name. A coordinator is firstmate's seat. */
export const AGENT_KINDS = ["coordinator"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

/**
 * When a server start wakes the seat: at every start, or only when something needs it (a lost or
 * unlaunched worker, or a request that fell due).
 */
export const SEAT_WAKES = ["every-start", "when-needed"] as const;
export type SeatWakes = (typeof SEAT_WAKES)[number];

/** `adopted`: a worker that was already running when the record first heard of it. */
export const ATTEMPT_ORIGINS = ["spawn", "adopted"] as const;
export type AttemptOrigin = (typeof ATTEMPT_ORIGINS)[number];

/**
 * How an attempt ended. `abandoned`: its launch never took, so its task goes back to the queue.
 * `replaced`: a new agent took over. `parked`: the lane waits for review with no agent.
 */
export const ATTEMPT_OUTCOMES = [
  "done",
  "stopped",
  "abandoned",
  "replaced",
  "parked",
  "lost",
] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];

/**
 * What a server start's pass found or did for one open attempt; attempts it left alone are not
 * listed. `resuming` is followed by a later item once T3's own continuation settles.
 */
export const RESTART_ACTIONS = [
  "resuming",
  "resumed",
  "held",
  "nudged",
  "lost",
  "archived",
  "unbound",
] as const;
export type RestartAction = (typeof RESTART_ACTIONS)[number];

/** Where a command came in. `engine` is the record's own checker. */
export const WORK_DOORS = ["cli", "app", "agent", "engine"] as const;
export type WorkDoor = (typeof WORK_DOORS)[number];

export interface TaskRow {
  readonly id: number;
  readonly slug: string;
  readonly title: string;
  readonly kind: WorkTaskKind | null;
  readonly project: string | null;
  readonly state: WorkTaskState;
  readonly priority: number | null;
  readonly rank: number;
  readonly notes: string;
  readonly opened_on: string | null;
  readonly closed_on: string | null;
}

export interface LinkRow {
  readonly id: number;
  readonly task_id: number;
  readonly kind: LinkKind;
  readonly target_slug: string;
  readonly target_id: number | null;
  readonly reason: string | null;
  readonly seq: number;
}

export interface WaitRow {
  readonly id: number;
  readonly task_id: number;
  readonly kind: WorkWaitKind;
  readonly reason: string | null;
  readonly until: string | null;
  readonly set_at: string | null;
  readonly parked_at: string | null;
  readonly words: string | null;
  readonly cleared_at: string | null;
}

export interface DecisionRow {
  readonly id: number;
  readonly task_id: number;
  readonly state: "open" | "answered" | "closed";
  readonly question: string | null;
  readonly asked_at: string | null;
  readonly origin: string | null;
  readonly status_key: string | null;
  readonly status_key_task: string | null;
  readonly new_question: string | null;
  readonly put_off_at: string | null;
  readonly defer_until: string | null;
  readonly answer_kind: "words" | "evidence" | null;
  readonly answer: string | null;
  readonly selected: string | null;
  readonly answered_at: string | null;
  readonly digest: string | null;
  readonly mode: DecisionMode | null;
  readonly recorded_by: string | null;
  readonly closed_at: string | null;
}

/** One line of what an experiment held true, and the words behind it. The current one has no end. */
export interface ExperimentTermRow {
  readonly id: number;
  readonly task_id: number;
  readonly now: string;
  readonly words: string;
  readonly set_at: string;
  readonly ended_at: string | null;
  /** On the last line of an experiment that has ended. */
  readonly outcome: WorkExperimentOutcome | null;
  readonly end_words: string | null;
}

export interface ExperimentSwitchRow extends WorkSwitch {
  readonly id: number;
  readonly task_id: number;
}

export interface ScheduleRow {
  readonly task_id: number;
  /** With `unit`: how often; both null for once. */
  readonly every: number | null;
  readonly unit: WorkRepeat["unit"] | null;
  readonly next_on: string;
  readonly end_words: string | null;
}

export interface ScheduleRunRow {
  readonly id: number;
  readonly task_id: number;
  readonly planned_on: string | null;
  readonly ran_on: string;
  readonly recorded_at: string;
  readonly found: string;
}

export interface RequestRow {
  readonly id: number;
  readonly kind: RequestKind;
  readonly key: string;
  readonly task_id: number | null;
  readonly detail: string;
  readonly opened_at: string;
  readonly resolved_at: string | null;
  readonly resolution: string | null;
  readonly due_at: string | null;
  /** When the record's timer saw `due_at` pass; the seat's wake is owed from then. */
  readonly fell_due_at: string | null;
  /** The seat session that took it on, so a later session knows its holder is gone. */
  readonly leased_to_generation: number | null;
  readonly claimed_at: string | null;
}

export interface AgentRow {
  readonly id: string;
  readonly kind: AgentKind;
  readonly thread_id: string;
  readonly registered_at: string;
  readonly retired_at: string | null;
  /** Goes up by one with each new conversation in the seat's thread, or a move to another. */
  readonly generation: number;
  /** The T3 run that started the current conversation, once T3 has named it. */
  readonly session_run: string | null;
  readonly wakes: SeatWakes;
}

export interface AttemptRow {
  /** `<slug>#<n>`, and the launch's `clientRequestId`, so a repeated launch returns its thread. */
  readonly id: string;
  readonly task_id: number;
  readonly n: number;
  readonly origin: AttemptOrigin;
  readonly thread_id: string | null;
  readonly opened_at: string;
  readonly bound_at: string | null;
  readonly closed_at: string | null;
  readonly outcome: AttemptOutcome | null;
}

export interface ServerStartRow {
  readonly started_at: string;
  readonly reconciled_at: string;
  readonly requested: number;
  /** JSON: the pass's items, in the order they were recorded. */
  readonly outcome: string;
}

export interface EventRow {
  readonly seq: number;
  readonly at: string;
  readonly door: WorkDoor;
  readonly actor: string;
  readonly request_id: string;
  readonly command: string;
  readonly payload: string;
  readonly result: string;
}

/** The old format's hold kinds, one to one with the record's waits. */
export const HOLD_KIND_OF_WAIT = {
  parked: "parked",
  "not-before": "future",
  external: "external",
  "no-room": "load",
} as const satisfies Partial<Record<WorkWaitKind, string>>;

export const WAIT_OF_HOLD_KIND = {
  parked: "parked",
  future: "not-before",
  external: "external",
  load: "no-room",
} as const satisfies Record<string, WorkWaitKind>;

/** Seconds precision in UTC, the form every recorded instant uses. */
export const instantText = (epochMillis: number): string =>
  `${DateTime.formatIso(DateTime.makeUnsafe(epochMillis)).slice(0, 19)}Z`;
