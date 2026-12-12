import type {
  WorkExperimentDetail,
  WorkFinding,
  WorkHealth,
  WorkItem,
  WorkItemStatus,
  WorkNight,
  WorkReason,
  WorkReviewDetail,
  WorkReviewSchedule,
  WorkTaskState,
  WorkView,
} from "@t3tools/contracts/work";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  type DecisionRow,
  type EventRow,
  instantText,
  type LinkRow,
  type RequestRow,
  type TaskRow,
  type WaitRow,
} from "./model.ts";
import { currentTerms, experimentDetail, openReviewSchedules, reviewDetail } from "./registry.ts";

/** Nights run from this hour to the next morning's, until the window becomes data. */
const NIGHT_STARTS_AT = 22;
const NIGHT_ENDS_AT = 8;
const NIGHTS_SHOWN = 7;

export interface TaskLink {
  readonly kind: LinkRow["kind"];
  readonly target: string;
  /** Null when the target is not in the record. */
  readonly targetState: WorkTaskState | null;
  readonly reason: string | null;
}

export interface TaskDecision {
  readonly id: number;
  readonly state: DecisionRow["state"];
  readonly question: string | null;
  readonly askedAt: string | null;
  readonly origin: string | null;
  readonly statusKey: string | null;
  readonly statusKeyTask: string | null;
  readonly newQuestion: string | null;
  readonly putOffAt: string | null;
  readonly deferUntil: string | null;
  readonly answerKind: DecisionRow["answer_kind"];
  readonly answer: string | null;
  readonly selected: string | null;
  readonly answeredAt: string | null;
  readonly digest: string | null;
  readonly mode: DecisionRow["mode"];
  readonly closedAt: string | null;
}

export interface TaskWait {
  readonly kind: WaitRow["kind"];
  readonly reason: string | null;
  readonly until: string | null;
  readonly setAt: string | null;
  readonly parkedAt: string | null;
  readonly words: string | null;
  readonly clearedAt: string | null;
}

export interface TaskSummary {
  readonly id: number;
  readonly slug: string;
  readonly title: string;
  readonly kind: TaskRow["kind"];
  readonly project: string | null;
  readonly state: WorkTaskState;
  /** Computed, never stored: what the task is doing now. */
  readonly status: WorkItemStatus | "done";
  readonly priority: number | null;
  readonly openedOn: string | null;
  readonly closedOn: string | null;
  readonly reasons: ReadonlyArray<WorkReason>;
  readonly links: ReadonlyArray<TaskLink>;
  /** Waits still in force. */
  readonly waits: ReadonlyArray<TaskWait>;
  /** The question waiting on the user, if there is one. */
  readonly decision: TaskDecision | null;
  /** What an experiment that is on holds true now. */
  readonly now?: string;
  /** When an open review is next due. */
  readonly schedule?: WorkReviewSchedule;
  readonly notes?: string;
}

export interface TaskDetail extends TaskSummary {
  readonly notes: string;
  /** Every question the task has carried, oldest first. */
  readonly decisions: ReadonlyArray<TaskDecision>;
  /** Every wait it has had, ended ones included. */
  readonly allWaits: ReadonlyArray<TaskWait>;
  readonly experiment?: WorkExperimentDetail;
  readonly review?: WorkReviewDetail;
}

const decisionOf = (row: DecisionRow): TaskDecision => ({
  id: row.id,
  state: row.state,
  question: row.question,
  askedAt: row.asked_at,
  origin: row.origin,
  statusKey: row.status_key,
  statusKeyTask: row.status_key_task,
  newQuestion: row.new_question,
  putOffAt: row.put_off_at,
  deferUntil: row.defer_until,
  answerKind: row.answer_kind,
  answer: row.answer,
  selected: row.selected,
  answeredAt: row.answered_at,
  digest: row.digest,
  mode: row.mode,
  closedAt: row.closed_at,
});

const waitOf = (row: WaitRow): TaskWait => ({
  kind: row.kind,
  reason: row.reason,
  until: row.until,
  setAt: row.set_at,
  parkedAt: row.parked_at,
  words: row.words,
  clearedAt: row.cleared_at,
});

interface LinkWithTarget extends LinkRow {
  readonly target_state: WorkTaskState | null;
}

/** Every named reason an open task is not moving; an empty list means running or ready. */
const reasonsOf = (
  task: TaskRow,
  links: ReadonlyArray<LinkWithTarget>,
  waits: ReadonlyArray<WaitRow>,
  decision: DecisionRow | undefined,
  schedule: WorkReviewSchedule | undefined,
  today: string,
): Array<WorkReason> => {
  const reasons: Array<WorkReason> = [];
  const parked = waits.find((wait) => wait.kind === "parked");
  if (task.kind === "idea") {
    reasons.push({
      kind: "idea",
      detail: "",
      since: task.opened_on,
      until: null,
      due: false,
    });
  }
  // A parked call is set aside, so it shows as its park, not as a question waiting on the user.
  if (decision !== undefined && parked === undefined) {
    reasons.push({
      kind: "decision",
      detail: decision.question ?? "",
      since: decision.asked_at,
      until: decision.defer_until,
      due: decision.defer_until !== null && decision.defer_until <= today,
    });
  }
  for (const link of links) {
    if (link.kind !== "blocked-by" || link.target_state === null || link.target_state === "done") {
      continue;
    }
    reasons.push({
      kind: "blocked",
      detail: link.target_slug,
      since: null,
      until: null,
      due: false,
    });
  }
  // Nothing has to clear this one: the review is ready once its day comes, or under way if someone
  // starts it early.
  if (task.state === "queued" && schedule?.state === "planned") {
    reasons.push({
      kind: "not-before",
      detail: "",
      since: null,
      until: schedule.nextOn,
      due: false,
    });
  }
  for (const wait of waits) {
    reasons.push({
      kind: wait.kind,
      detail:
        wait.kind === "parked"
          ? (wait.words ?? wait.reason ?? decision?.question ?? "")
          : (wait.reason ?? ""),
      since: wait.parked_at ?? wait.set_at,
      until: wait.until,
      due: wait.until !== null && wait.until <= today,
    });
  }
  return reasons;
};

const byTask = <Row extends { readonly task_id: number }>(rows: ReadonlyArray<Row>) => {
  const groups = new Map<number, Array<Row>>();
  for (const row of rows) {
    const list = groups.get(row.task_id);
    if (list === undefined) groups.set(row.task_id, [row]);
    else list.push(row);
  }
  return groups;
};

const today = DateTime.nowInCurrentZone.pipe(Effect.map(DateTime.formatIsoDate));

const summarize = Effect.fnUntraced(function* (
  tasks: ReadonlyArray<TaskRow>,
  options: { readonly notes: boolean },
) {
  const sql = yield* SqlClient.SqlClient;
  const day = yield* today;
  const ids = tasks.map((task) => task.id);
  if (ids.length === 0) return [];
  // The open list is a few hundred rows, so each table is read once and joined here.
  const scoped = ids.length <= 500;
  const links = byTask(
    scoped
      ? yield* sql<LinkWithTarget>`
          SELECT links.*, target.state AS target_state FROM links
          LEFT JOIN tasks AS target ON target.id = links.target_id
          WHERE ${sql.in("links.task_id", ids)} ORDER BY links.task_id, links.seq
        `
      : yield* sql<LinkWithTarget>`
          SELECT links.*, target.state AS target_state FROM links
          LEFT JOIN tasks AS target ON target.id = links.target_id
          ORDER BY links.task_id, links.seq
        `,
  );
  const waits = byTask(
    yield* sql<WaitRow>`SELECT * FROM waits WHERE cleared_at IS NULL ORDER BY task_id, id`,
  );
  const decisions = new Map(
    (yield* sql<DecisionRow>`SELECT * FROM decisions WHERE state = 'open'`).map((row) => [
      row.task_id,
      row,
    ]),
  );
  const terms = yield* currentTerms();
  const schedules = yield* openReviewSchedules();
  return tasks.map((task): TaskSummary => {
    const taskLinks = links.get(task.id) ?? [];
    const taskWaits = waits.get(task.id) ?? [];
    const decision = decisions.get(task.id);
    const now = terms.get(task.id);
    const schedule = schedules.get(task.id);
    const reasons =
      task.state === "done" ? [] : reasonsOf(task, taskLinks, taskWaits, decision, schedule, day);
    return {
      id: task.id,
      slug: task.slug,
      title: task.title,
      kind: task.kind,
      project: task.project,
      state: task.state,
      status:
        task.state === "done"
          ? "done"
          : reasons.length > 0
            ? "waiting"
            : task.state === "in_flight"
              ? "running"
              : "ready",
      priority: task.priority,
      openedOn: task.opened_on,
      closedOn: task.closed_on,
      reasons,
      links: taskLinks.map((link) => ({
        kind: link.kind,
        target: link.target_slug,
        targetState: link.target_state,
        reason: link.reason,
      })),
      waits: taskWaits.map(waitOf),
      decision: decision === undefined ? null : decisionOf(decision),
      ...(now === undefined ? {} : { now }),
      ...(schedule === undefined ? {} : { schedule }),
      ...(options.notes ? { notes: task.notes } : {}),
    };
  });
});

export interface ListOptions {
  /** Defaults to the open states. */
  readonly states?: ReadonlyArray<WorkTaskState>;
  readonly notes?: boolean;
  /** Newest first, for done tasks, which are many. */
  readonly limit?: number;
}

/** Tasks in the order the record keeps them; done ones newest first. */
export const listTasks = Effect.fn("WorkEngine.listTasks")(function* (options: ListOptions = {}) {
  const sql = yield* SqlClient.SqlClient;
  const states = options.states ?? ["in_flight", "queued"];
  const open = states.filter((state) => state !== "done");
  const rows: Array<TaskRow> = [];
  if (open.length > 0) {
    rows.push(
      ...(yield* sql<TaskRow>`
        SELECT * FROM tasks WHERE ${sql.in("state", open)}
        ORDER BY (state = 'queued'), rank, id
      `),
    );
  }
  if (states.includes("done")) {
    rows.push(
      ...(yield* sql<TaskRow>`
        SELECT * FROM tasks WHERE state = 'done'
        ORDER BY closed_on DESC, id DESC LIMIT ${options.limit ?? 50}
      `),
    );
  }
  return yield* summarize(rows, { notes: options.notes ?? false });
});

/** Queued tasks with nothing in their way, most urgent first. */
export const readyTasks = Effect.fn("WorkEngine.readyTasks")(function* () {
  const tasks = yield* listTasks({ states: ["queued"] });
  return tasks
    .filter((task) => task.status === "ready")
    .sort((left, right) => (left.priority ?? 5) - (right.priority ?? 5));
});

/** One task in full: the open one of that name, else the one closed last. */
export const showTask = Effect.fn("WorkEngine.showTask")(function* (slug: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<TaskRow>`
    SELECT * FROM tasks WHERE slug = ${slug} ORDER BY (state != 'done') DESC, id DESC LIMIT 1
  `;
  const task = rows[0];
  if (task === undefined) return undefined;
  const [summary] = yield* summarize([task], { notes: true });
  const decisions = yield* sql<DecisionRow>`
    SELECT * FROM decisions WHERE task_id = ${task.id} ORDER BY id
  `;
  const waits = yield* sql<WaitRow>`SELECT * FROM waits WHERE task_id = ${task.id} ORDER BY id`;
  const experiment = task.kind === "experiment" ? yield* experimentDetail(task.id) : undefined;
  const review = task.kind === "review" ? yield* reviewDetail(task.id) : undefined;
  return {
    ...summary!,
    notes: task.notes,
    decisions: decisions.map(decisionOf),
    allWaits: waits.map(waitOf),
    ...(experiment === undefined ? {} : { experiment }),
    ...(review === undefined ? {} : { review }),
  } satisfies TaskDetail;
});

export interface DecisionListing extends TaskDecision {
  readonly slug: string;
  readonly title: string;
  readonly taskState: WorkTaskState;
  /** The user set the task aside, so the question is not waiting on them. */
  readonly parked: boolean;
}

/** Questions for the user, newest first. */
export const listDecisions = Effect.fn("WorkEngine.listDecisions")(function* (options: {
  readonly state?: DecisionRow["state"];
  readonly limit?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<
    DecisionRow & {
      readonly slug: string;
      readonly title: string;
      readonly task_state: WorkTaskState;
      readonly parked: number;
    }
  >`
    SELECT decisions.*, tasks.slug, tasks.title, tasks.state AS task_state,
      EXISTS (
        SELECT 1 FROM waits
        WHERE waits.task_id = tasks.id AND waits.kind = 'parked' AND waits.cleared_at IS NULL
      ) AS parked
    FROM decisions JOIN tasks ON tasks.id = decisions.task_id
    WHERE ${options.state === undefined ? sql`1 = 1` : sql`decisions.state = ${options.state}`}
    ORDER BY COALESCE(decisions.answered_at, decisions.asked_at, '') DESC, decisions.id DESC
    LIMIT ${options.limit ?? 100}
  `;
  return rows.map((row): DecisionListing => ({
    ...decisionOf(row),
    slug: row.slug,
    title: row.title,
    taskState: row.task_state,
    parked: row.parked === 1,
  }));
});

export const listRequests = Effect.fn("WorkEngine.listRequests")(function* (options: {
  readonly open: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<RequestRow & { readonly slug: string | null }>`
    SELECT requests.*, tasks.slug FROM requests LEFT JOIN tasks ON tasks.id = requests.task_id
    WHERE ${options.open ? sql`requests.resolved_at IS NULL` : sql`1 = 1`}
    ORDER BY requests.id DESC LIMIT 200
  `;
});

/** The record's history, newest first. */
export const listEvents = Effect.fn("WorkEngine.listEvents")(function* (options: {
  readonly command?: string;
  readonly limit?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<EventRow>`
    SELECT * FROM events
    WHERE ${options.command === undefined ? sql`1 = 1` : sql`command = ${options.command}`}
    ORDER BY seq DESC LIMIT ${options.limit ?? 50}
  `;
});

const nights = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.nowInCurrentZone;
  const startOfToday = DateTime.startOf(now, "day");
  // Before the evening, the last night to show is the one that began yesterday.
  const latest =
    DateTime.toParts(now).hour >= NIGHT_STARTS_AT
      ? startOfToday
      : DateTime.subtract(startOfToday, { days: 1 });
  const windows = Array.from({ length: NIGHTS_SHOWN }, (_, index) => {
    const day = DateTime.subtract(latest, { days: NIGHTS_SHOWN - 1 - index });
    const morning = DateTime.add(day, { days: 1 });
    return {
      night: DateTime.formatIsoDate(day),
      morning: DateTime.formatIsoDate(morning),
      // Wall-clock hours, so a night keeps its edges across a daylight-saving change.
      from: instantText(DateTime.toEpochMillis(DateTime.setParts(day, { hour: NIGHT_STARTS_AT }))),
      to: instantText(DateTime.toEpochMillis(DateTime.setParts(morning, { hour: NIGHT_ENDS_AT }))),
    };
  });
  const first = (yield* sql<{ readonly at: string | null }>`SELECT MIN(at) AS at FROM events`)[0]
    ?.at;
  const endsWithoutTaskDone = sql`SELECT id FROM tasks WHERE kind IN ('experiment', 'review')`;
  // Work starts by hand, or with the worker that took it off the queue if its launch took.
  const events = yield* sql<{
    readonly kind: "started" | "landed";
    readonly at: string;
    readonly task: number;
  }>`
    SELECT
      CASE command WHEN 'task.done' THEN 'landed' ELSE 'started' END AS kind, at,
      CASE WHEN command IN ('task.start', 'task.done') THEN json_extract(events.result, '$.id')
        ELSE (SELECT task_id FROM attempts WHERE id = json_extract(events.result, '$.id'))
      END AS task
    FROM events
    WHERE at >= ${windows[0]!.from} AND (
      (
        command IN ('task.start', 'task.done')
        AND json_extract(result, '$.id') NOT IN (${endsWithoutTaskDone})
      )
      OR (
        command IN ('attempt.open', 'attempt.adopt') AND json_extract(result, '$.started') = 1
        AND json_extract(result, '$.id') NOT IN (
          SELECT id FROM attempts WHERE outcome = 'abandoned' OR task_id IN (${endsWithoutTaskDone})
        )
      )
    )
  `;
  // Tasks that came in already closed. One the record closed itself is counted by its event.
  const closed = yield* sql<{ readonly closed_on: string; readonly count: number }>`
    SELECT closed_on, COUNT(*) AS count FROM tasks
    WHERE state = 'done' AND closed_on >= ${windows[0]!.morning} AND id NOT IN (${endsWithoutTaskDone})
      AND id NOT IN (SELECT json_extract(result, '$.id') FROM events WHERE command = 'task.done')
    GROUP BY closed_on
  `;
  return windows.map((window): WorkNight => {
    // A night the record did not see: only the closing dates of that morning are known.
    if (first == null || window.to <= first) {
      return {
        night: window.night,
        started: null,
        landed: closed.find((row) => row.closed_on === window.morning)?.count ?? 0,
        approximate: true,
      };
    }
    const during = events.filter((event) => event.at >= window.from && event.at < window.to);
    return {
      night: window.night,
      started: new Set(
        during.filter((event) => event.kind === "started").map((event) => event.task),
      ).size,
      landed: during.filter((event) => event.kind === "landed").length,
      approximate: false,
    };
  });
});

const healthOf = (
  tasks: ReadonlyArray<TaskSummary>,
  day: string,
  nightly: ReadonlyArray<WorkNight>,
): WorkHealth => {
  const ready = tasks.filter((task) => task.status === "ready");
  // Waiting on the user now: not parked, and not put off to a day still ahead.
  const asks = tasks.flatMap((task) =>
    task.decision !== null &&
    !task.waits.some((wait) => wait.kind === "parked") &&
    (task.decision.deferUntil === null || task.decision.deferUntil <= day)
      ? [task.decision]
      : [],
  );
  const oldest = (values: ReadonlyArray<string | null>) =>
    values.reduce<string | null>(
      (least, value) => (value !== null && (least === null || value < least) ? value : least),
      null,
    );
  return {
    readyNotStarted: {
      count: ready.length,
      // A repeating review opens anew each time it falls due, however long ago it was added.
      oldestOpenedOn: oldest(
        ready.map((task) => (task.schedule?.every ? task.schedule.nextOn : task.openedOn)),
      ),
    },
    waitingOnUser: {
      count: asks.length,
      oldestAskedAt: oldest(asks.map((ask) => ask.askedAt)),
      undated: asks.filter((ask) => ask.askedAt === null).length,
    },
    nights: nightly,
  };
};

/** The three numbers that say whether the record is healthy. */
export const health = Effect.fn("WorkEngine.health")(function* () {
  return healthOf(yield* listTasks(), yield* today, yield* nights());
});

// The page is a glance at a few hundred rows and is sent again on every change; whole questions
// and long titles would make each send several times the size.
const VIEW_TEXT_LIMIT = 160;
const clip = (text: string) =>
  text.length > VIEW_TEXT_LIMIT ? `${text.slice(0, VIEW_TEXT_LIMIT - 1).trimEnd()}…` : text;

/** Everything the read-only Work page shows. */
export const workView = Effect.fn("WorkEngine.workView")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.nowInCurrentZone;
  const tasks = yield* listTasks();
  const day = DateTime.formatIsoDate(now);
  const done = yield* sql<{ readonly count: number }>`
    SELECT COUNT(*) AS count FROM tasks WHERE state = 'done'
  `;
  const checked = yield* sql<{ readonly at: string | null }>`
    SELECT MAX(at) AS at FROM events WHERE command = 'record.check'
  `;
  const requests = yield* listRequests({ open: true });
  const count = (status: WorkItemStatus) => tasks.filter((task) => task.status === status).length;
  return {
    generatedAt: instantText(DateTime.toEpochMillis(now)),
    timeZone: DateTime.zoneToString(now.zone),
    today: day,
    health: healthOf(tasks, day, yield* nights()),
    counts: {
      running: count("running"),
      ready: count("ready"),
      waiting: count("waiting"),
      done: done[0]?.count ?? 0,
    },
    items: tasks.map((task): WorkItem => ({
      slug: task.slug,
      title: clip(task.title),
      kind: task.kind,
      project: task.project,
      status: task.status === "done" ? "waiting" : task.status,
      priority: task.priority,
      openedOn: task.openedOn,
      reasons: task.reasons.map((reason) => ({ ...reason, detail: clip(reason.detail) })),
    })),
    check: {
      lastCheckedAt: checked[0]?.at ?? null,
      findings: requests
        .filter((request) => request.kind === "invariant")
        .map((request): WorkFinding => ({
          rule: request.key.split(":")[0] ?? request.key,
          slug: request.slug,
          detail: request.detail,
        })),
    },
  } satisfies WorkView;
});
