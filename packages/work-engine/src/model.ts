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

export const REQUEST_KINDS = ["invariant"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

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
