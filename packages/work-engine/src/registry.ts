/** Reading the experiments and reviews: what is on, what is owed, and what is late. */
import type {
  WorkExperiment,
  WorkExperimentDetail,
  WorkReview,
  WorkReviewDetail,
  WorkReviewSchedule,
  WorkReviewState,
  WorkSwitch,
} from "@t3tools/contracts/work";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { scheduleDay } from "./day.ts";
import type {
  ExperimentSwitchRow,
  ExperimentTermRow,
  ScheduleRow,
  ScheduleRunRow,
  TaskRow,
} from "./model.ts";

interface ReviewRow extends ScheduleRow {
  readonly slug: string;
  readonly title: string;
  readonly state: TaskRow["state"];
  readonly experiment: string | null;
  readonly experiment_id: number | null;
  readonly parked: number;
  readonly last_ran_on: string | null;
  readonly last_found: string | null;
}

const reviewState = (row: ReviewRow, day: string): WorkReviewState =>
  row.state === "done"
    ? "closed"
    : row.parked === 1
      ? "set-aside"
      : row.next_on > day
        ? "planned"
        : row.next_on === day
          ? "due"
          : "late";

const scheduleOf = (row: ReviewRow, day: string): WorkReviewSchedule => ({
  experiment: row.experiment,
  state: reviewState(row, day),
  every: row.every === null || row.unit === null ? null : { count: row.every, unit: row.unit },
  nextOn: row.state === "done" ? null : row.next_on,
  lastRanOn: row.last_ran_on,
  lastFound: row.last_found,
});

const reviewOf = (row: ReviewRow, day: string): WorkReview => ({
  slug: row.slug,
  title: row.title,
  ...scheduleOf(row, day),
});

const reviewRows = Effect.fnUntraced(function* (options: { readonly closed: boolean }) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<ReviewRow>`
    SELECT schedules.*, tasks.slug, tasks.title, tasks.state,
      experiment.slug AS experiment, experiment.id AS experiment_id,
      last.ran_on AS last_ran_on, last.found AS last_found,
      EXISTS (
        SELECT 1 FROM waits
        WHERE waits.task_id = tasks.id AND waits.kind = 'parked' AND waits.cleared_at IS NULL
      ) AS parked
    FROM schedules
    JOIN tasks ON tasks.id = schedules.task_id AND tasks.kind = 'review'
    LEFT JOIN tasks AS experiment ON experiment.id = (
      SELECT links.target_id FROM links
      JOIN tasks AS parent ON parent.id = links.target_id AND parent.kind = 'experiment'
      WHERE links.task_id = tasks.id AND links.kind = 'parent' ORDER BY links.seq LIMIT 1
    )
    LEFT JOIN schedule_runs AS last ON last.id = (
      SELECT MAX(id) FROM schedule_runs WHERE task_id = tasks.id
    )
    WHERE ${options.closed ? sql`1 = 1` : sql`tasks.state != 'done'`}
    ORDER BY (tasks.state = 'done'), schedules.next_on, tasks.id
  `;
});

const today = DateTime.nowInCurrentZone.pipe(Effect.map(scheduleDay));

/** The schedule of every open review, by task id. */
export const openReviewSchedules = Effect.fnUntraced(function* () {
  const day = yield* today;
  const rows = yield* reviewRows({ closed: false });
  return new Map(rows.map((row) => [row.task_id, scheduleOf(row, day)]));
});

/** The line each experiment that is on holds true now, by task id. */
export const currentTerms = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<ExperimentTermRow>`
    SELECT * FROM experiment_terms WHERE ended_at IS NULL
  `;
  return new Map(rows.map((row) => [row.task_id, row.now]));
});

export const reviewDetail = Effect.fnUntraced(function* (taskId: number) {
  const sql = yield* SqlClient.SqlClient;
  const day = yield* today;
  const row = (yield* reviewRows({ closed: true })).find((review) => review.task_id === taskId);
  if (row === undefined) return undefined;
  const runs = yield* sql<ScheduleRunRow>`
    SELECT * FROM schedule_runs WHERE task_id = ${taskId} ORDER BY id DESC
  `;
  return {
    ...scheduleOf(row, day),
    endWords: row.end_words,
    runs: runs.map((run) => ({ plannedOn: run.planned_on, ranOn: run.ran_on, found: run.found })),
  } satisfies WorkReviewDetail;
});

const experimentOf = (
  terms: ReadonlyArray<ExperimentTermRow>,
  switches: ReadonlyArray<ExperimentSwitchRow>,
  reviews: ReadonlyArray<WorkReview>,
): WorkExperimentDetail => {
  const last = terms[terms.length - 1]!;
  return {
    state: last.ended_at === null ? "on" : "ended",
    now: last.now,
    words: last.words,
    since: last.set_at,
    startedAt: terms[0]!.set_at,
    endedAt: last.ended_at,
    outcome: last.outcome,
    endWords: last.end_words,
    switches: switches.map(({ path, must, text }): WorkSwitch => ({ path, must, text })),
    reviews,
    history: terms
      .slice(0, -1)
      .reverse()
      .map((term) => ({
        now: term.now,
        words: term.words,
        from: term.set_at,
        to: term.ended_at ?? term.set_at,
      })),
  };
};

/** Every experiment there has been, those that are on first, with all it holds. */
const loadExperiments = Effect.fnUntraced(function* (
  reviews: ReadonlyArray<ReviewRow>,
  day: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const tasks = yield* sql<TaskRow>`
    SELECT * FROM tasks WHERE kind = 'experiment' ORDER BY (state = 'done'), id DESC
  `;
  const terms = yield* sql<ExperimentTermRow>`SELECT * FROM experiment_terms ORDER BY id`;
  const switches = yield* sql<ExperimentSwitchRow>`SELECT * FROM experiment_switches ORDER BY id`;
  return tasks.map((task) => ({
    task,
    detail: experimentOf(
      terms.filter((term) => term.task_id === task.id),
      switches.filter((row) => row.task_id === task.id),
      reviews.filter((row) => row.experiment_id === task.id).map((row) => reviewOf(row, day)),
    ),
  }));
});

export const experimentDetail = Effect.fnUntraced(function* (taskId: number) {
  const experiments = yield* loadExperiments(yield* reviewRows({ closed: true }), yield* today);
  return experiments.find(({ task }) => task.id === taskId)?.detail;
});

export interface ExperimentListing {
  /** Today as schedules count it: from 06:00 to the next 06:00. */
  readonly day: string;
  readonly experiments: ReadonlyArray<WorkExperiment>;
  /** Reviews that judge no experiment. */
  readonly reviews: ReadonlyArray<WorkReview>;
}

/**
 * Every experiment that is on, every one that ended with a review still owed, and the reviews
 * that stand alone, soonest first. `all` adds what is finished.
 */
export const listExperiments = Effect.fn("WorkEngine.listExperiments")(function* (
  options: { readonly all?: boolean } = {},
) {
  const day = yield* today;
  const reviews = yield* reviewRows({ closed: true });
  const experiments = yield* loadExperiments(reviews, day);
  return {
    day,
    experiments: experiments
      .filter(
        ({ detail }) =>
          options.all ||
          detail.state === "on" ||
          detail.reviews.some((review) => review.state !== "closed"),
      )
      .map(({ task, detail }) => ({
        slug: task.slug,
        title: task.title,
        project: task.project,
        ...detail,
      })),
    reviews: reviews
      .filter((row) => row.experiment_id === null && (options.all || row.state !== "done"))
      .map((row) => reviewOf(row, day)),
  } satisfies ExperimentListing;
});
