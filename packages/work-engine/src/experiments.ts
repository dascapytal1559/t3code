import type { WorkRepeat, WorkTaskKind } from "@t3tools/contracts/work";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import type { WorkCommandOf, WorkCommandType, WorkRefused } from "./commands.ts";
import type { ExperimentSwitchRow, ScheduleRow, TaskRow } from "./model.ts";
import {
  activeWaits,
  addLink,
  checkTitle,
  closeAttemptOfTask,
  closeTask,
  type CommandContext,
  type CommandResult,
  dropLayoutHints,
  ensureProject,
  insertTask,
  nextRank,
  openDecision,
  openTask,
  refuse,
  resolveSlug,
  trimNotes,
} from "./tasks.ts";

type ExperimentCommandType = Extract<WorkCommandType, `${"experiment" | "review"}.${string}`>;
type ExperimentCommand = WorkCommandOf<ExperimentCommandType>;

/** What to send instead of a plain task command, which would go round the rules of each kind. */
const OWN_COMMANDS: {
  readonly [Kind in WorkTaskKind]?: { readonly [command: string]: string };
} = {
  experiment: {
    "task.add": "Put it on with experiment.start, which plans its review with it",
    "task.done": "End it with experiment.end, which says how it ended and in the user's words",
    "task.remove": "End it with experiment.end; what was tried stays in the record",
    "task.reopen": "Put it on again with experiment.start",
    "task.park": "Its rule is in force, so it cannot be set aside. End it with experiment.end",
    kind: "End it with experiment.end and add the other task",
  },
  review: {
    "task.add": "Plan it with review.add, which gives it its date",
    "task.done": "Record what it found with review.run, or stop it with review.end",
    "task.remove": "Stop it with review.end, in the user's words",
    "task.reopen": "Plan it again with review.add",
    "wait.set": "Its date is its own. Change it with review.move",
    kind: "Stop it with review.end and add the other task",
  },
};

export const checkOwnCommand = (slug: string, kind: WorkTaskKind | null, command: string) => {
  const instead = kind === null ? undefined : OWN_COMMANDS[kind]?.[command];
  return instead === undefined
    ? Effect.void
    : refuse(
        "kind-has-own-command",
        `"${slug}" is ${kind === "experiment" ? "an" : "a"} ${kind}. ${instead}.`,
      );
};

const dateOf = (day: string) => DateTime.makeUnsafe(`${day}T00:00:00Z`);

/** The first day of the rhythm through `from` that comes after `day`. */
const nextInRhythm = (from: string, every: WorkRepeat, day: string): string => {
  let next = from;
  while (next <= day) {
    next = DateTime.formatIsoDateUtc(
      DateTime.add(dateOf(next), { [`${every.unit}s`]: every.count }),
    );
  }
  return next;
};

const needWords = (words: string | undefined, what: string) => {
  const said = trimNotes(words ?? "").trim();
  return said === ""
    ? refuse("needs-words", `${what} takes the user's own words. Put what they said in \`words\`.`)
    : Effect.succeed(said);
};

const checkNotPassed = (ctx: CommandContext, on: string) =>
  on >= ctx.day
    ? Effect.void
    : refuse(
        "date-has-passed",
        `${on} has passed; today is ${ctx.day}. Plan the review for today or later.`,
      );

// Every month must have the day, or the rhythm would drift to an earlier one for good.
const checkMonthDay = (on: string, every: WorkRepeat | null) =>
  every?.unit !== "month" || Number(on.slice(8)) <= 28
    ? Effect.void
    : refuse(
        "month-day",
        `Not every month has a day ${on.slice(8)}. A monthly review falls on a day from 1 to 28.`,
      );

/** The queued task of that name turned into `kind`, or a new one. */
const adoptOrInsert = Effect.fnUntraced(function* (
  ctx: CommandContext,
  wanted: {
    readonly slug: string;
    readonly title?: string | undefined;
    readonly project?: string | undefined;
    readonly notes?: string | undefined;
  },
  kind: "experiment" | "review",
) {
  const { sql } = ctx;
  const state = kind === "experiment" ? "in_flight" : "queued";
  const open = yield* sql<TaskRow>`
    SELECT * FROM tasks WHERE slug = ${wanted.slug} AND state != 'done'
  `;
  const task = open[0];
  if (task === undefined) {
    if (wanted.title === undefined) {
      return yield* refuse(
        "needs-title",
        `There is no open task "${wanted.slug}" to turn into ${kind === "experiment" ? "an" : "a"} ${kind}. Give a title to add one.`,
      );
    }
    return yield* insertTask(ctx, { ...wanted, title: wanted.title, kind, state });
  }
  if (task.kind === "experiment" || task.kind === "review") {
    return yield* refuse(
      task.kind === "experiment" ? "already-on" : "already-planned",
      task.kind === "experiment"
        ? `"${task.slug}" is an experiment that is already on. Use experiment.change, or another name.`
        : `"${task.slug}" is a review that is already planned. Use review.move, or another name.`,
    );
  }
  const inTheWay =
    task.state === "in_flight"
      ? "is under way"
      : (yield* activeWaits(ctx, task.id)).some((wait) => wait.kind === "parked")
        ? "is set aside"
        : (yield* openDecision(ctx, task.id)) !== undefined
          ? "still has an open question"
          : undefined;
  if (inTheWay !== undefined) {
    return yield* refuse(
      "work-under-way",
      `"${task.slug}" ${inTheWay}, so it cannot become ${kind === "experiment" ? "an" : "a"} ${kind}. Settle that first, or give another name.`,
    );
  }
  if (wanted.title !== undefined) yield* checkTitle(wanted.title);
  yield* ensureProject(ctx, wanted.project);
  const notes = trimNotes([task.notes, wanted.notes ?? ""].filter((part) => part).join("\n\n"));
  const updated = yield* sql<TaskRow>`
    UPDATE tasks SET
      kind = ${kind}, state = ${state}, title = ${wanted.title ?? task.title}, notes = ${notes},
      project = ${wanted.project ?? task.project}, rank = ${yield* nextRank(ctx)}
    WHERE id = ${task.id}
    RETURNING *
  `;
  // Its date is now its schedule's, or it has begun; either way the old one no longer holds it.
  yield* sql`
    UPDATE waits SET cleared_at = ${ctx.at}
    WHERE task_id = ${task.id} AND kind = 'not-before' AND cleared_at IS NULL
  `;
  yield* dropLayoutHints(ctx, task.id);
  return updated[0]!;
});

const planReview = Effect.fnUntraced(function* (
  ctx: CommandContext,
  review: Omit<WorkCommandOf<"review.add">, "type">,
) {
  const every = review.every ?? null;
  yield* checkNotPassed(ctx, review.on);
  yield* checkMonthDay(review.on, every);
  const task = yield* adoptOrInsert(ctx, review, "review");
  yield* ctx.sql`
    INSERT INTO schedules (task_id, every, unit, next_on)
    VALUES (${task.id}, ${every?.count ?? null}, ${every?.unit ?? null}, ${review.on})
  `;
  if (review.experiment !== undefined) {
    yield* addLink(ctx, task, "parent", review.experiment, null);
  }
  return task;
});

const replaceSwitches = Effect.fnUntraced(function* (
  ctx: CommandContext,
  taskId: number,
  switches: NonNullable<WorkCommandOf<"experiment.change">["switches"]>,
) {
  yield* ctx.sql`DELETE FROM experiment_switches WHERE task_id = ${taskId}`;
  for (const { path, must, text } of switches) {
    if (!/^~?\/[^/*][^*]*$/.test(path)) {
      return yield* refuse(
        "switch-not-exact",
        `"${path}" does not name one file. Give its whole path, from / or ~/.`,
      );
    }
    yield* ctx.sql`
      INSERT INTO experiment_switches (task_id, path, must, text)
      VALUES (${taskId}, ${path}, ${must}, ${text ?? null})
    `;
  }
});

const openOfKind = Effect.fnUntraced(function* (
  ctx: CommandContext,
  slug: string,
  kind: "experiment" | "review",
) {
  const task = yield* openTask(ctx, slug);
  return task.kind === kind
    ? task
    : yield* refuse(
        `not-${kind === "experiment" ? "an-experiment" : "a-review"}`,
        `"${slug}" is not ${kind === "experiment" ? "an" : "a"} ${kind}. List them with \`t3-work experiments\`.`,
      );
});

const openReview = Effect.fnUntraced(function* (ctx: CommandContext, slug: string) {
  const task = yield* openOfKind(ctx, slug, "review");
  const schedules = yield* ctx.sql<ScheduleRow>`
    SELECT * FROM schedules WHERE task_id = ${task.id}
  `;
  const { every, unit, next_on: nextOn } = schedules[0]!;
  return {
    task,
    nextOn,
    every: every === null || unit === null ? null : ({ count: every, unit } satisfies WorkRepeat),
  };
});

/** The reviews still owed on an experiment, soonest first. */
const owedReviews = (ctx: CommandContext, experimentId: number) =>
  ctx.sql<{ readonly slug: string; readonly on: string }>`
    SELECT tasks.slug, schedules.next_on AS "on" FROM links
    JOIN tasks ON tasks.id = links.task_id AND tasks.kind = 'review' AND tasks.state != 'done'
    JOIN schedules ON schedules.task_id = tasks.id
    WHERE links.kind = 'parent' AND links.target_id = ${experimentId}
    ORDER BY schedules.next_on, tasks.id
  `;

export const applyExperimentCommand = Effect.fnUntraced(function* (
  ctx: CommandContext,
  command: ExperimentCommand,
): Effect.fn.Return<CommandResult, WorkRefused | SqlError.SqlError> {
  const { sql } = ctx;
  switch (command.type) {
    case "experiment.start": {
      const words = yield* needWords(command.words, "Starting an experiment");
      const reviews = command.reviews ?? [];
      if (reviews.length === 0) {
        return yield* refuse(
          "no-review-planned",
          `An experiment starts with the day it will be judged. Give \`reviews\` at least one, such as [{"slug":"${command.slug}-eval","title":"…","on":"${ctx.day}"}].`,
        );
      }
      const task = yield* adoptOrInsert(ctx, command, "experiment");
      yield* sql`
        INSERT INTO experiment_terms (task_id, now, words, set_at)
        VALUES (${task.id}, ${command.now}, ${words}, ${ctx.at})
      `;
      yield* replaceSwitches(ctx, task.id, command.switches ?? []);
      for (const review of reviews) {
        const planned = yield* planReview(ctx, { ...review, experiment: task.slug });
        yield* sql`
          UPDATE tasks SET project = ${task.project} WHERE id = ${planned.id} AND project IS NULL
        `;
      }
      return { slug: task.slug, id: task.id, reviews: yield* owedReviews(ctx, task.id) };
    }
    case "experiment.change": {
      const words = yield* needWords(command.words, "Changing an experiment");
      const task = yield* openOfKind(ctx, command.slug, "experiment");
      if (command.title !== undefined) {
        yield* checkTitle(command.title);
        yield* sql`UPDATE tasks SET title = ${command.title} WHERE id = ${task.id}`;
      }
      yield* sql`
        UPDATE experiment_terms SET ended_at = ${ctx.at}
        WHERE task_id = ${task.id} AND ended_at IS NULL
      `;
      yield* sql`
        INSERT INTO experiment_terms (task_id, now, words, set_at)
        VALUES (${task.id}, ${command.now}, ${words}, ${ctx.at})
      `;
      if (command.switches !== undefined) yield* replaceSwitches(ctx, task.id, command.switches);
      return { slug: task.slug, id: task.id, reviews: yield* owedReviews(ctx, task.id) };
    }
    case "experiment.end": {
      const words = yield* needWords(command.words, "Ending an experiment");
      const task = yield* openOfKind(ctx, command.slug, "experiment");
      yield* sql`
        UPDATE experiment_terms
        SET ended_at = ${ctx.at}, outcome = ${command.outcome}, end_words = ${words}
        WHERE task_id = ${task.id} AND ended_at IS NULL
      `;
      yield* closeTask(ctx, task.id);
      const switches = yield* sql<ExperimentSwitchRow>`
        SELECT * FROM experiment_switches WHERE task_id = ${task.id} ORDER BY id
      `;
      return {
        slug: task.slug,
        id: task.id,
        outcome: command.outcome,
        reviews: yield* owedReviews(ctx, task.id),
        switches: switches.map(({ path, must, text }) => ({ path, must, text })),
      };
    }
    case "review.add": {
      if (command.experiment !== undefined) {
        const target = yield* resolveSlug(sql, command.experiment);
        if (target?.kind !== "experiment") {
          return yield* refuse(
            "not-an-experiment",
            `There is no experiment "${command.experiment}" to review. Leave \`experiment\` out for a review that stands alone.`,
          );
        }
      }
      const task = yield* planReview(ctx, command);
      return { slug: task.slug, id: task.id, nextOn: command.on };
    }
    case "review.run": {
      const { task, every, nextOn } = yield* openReview(ctx, command.slug);
      const ranOn = command.ranOn ?? ctx.day;
      if (ranOn > ctx.day) {
        return yield* refuse(
          "day-ahead",
          `It cannot have run on ${ranOn}; today is ${ctx.day}. Leave \`ranOn\` out for today.`,
        );
      }
      if (command.nextOn !== undefined) {
        yield* checkNotPassed(ctx, command.nextOn);
        yield* checkMonthDay(command.nextOn, every);
        if (command.nextOn <= ranOn) {
          return yield* refuse(
            "next-before-run",
            `The next one, ${command.nextOn}, has to come after the day it ran, ${ranOn}.`,
          );
        }
      }
      // Before its day, a repeating review had an extra look, and the planned one is still owed.
      const owed = every === null || nextOn <= ranOn ? nextOn : null;
      yield* sql`
        INSERT INTO schedule_runs (task_id, planned_on, ran_on, recorded_at, found)
        VALUES (${task.id}, ${owed}, ${ranOn}, ${ctx.at}, ${command.found})
      `;
      const next =
        command.nextOn ?? (every === null ? undefined : nextInRhythm(nextOn, every, ranOn));
      if (next === undefined) {
        yield* closeTask(ctx, task.id);
        return { slug: task.slug, id: task.id, nextOn: null };
      }
      yield* sql`UPDATE schedules SET next_on = ${next} WHERE task_id = ${task.id}`;
      yield* sql`UPDATE tasks SET state = 'queued' WHERE id = ${task.id}`;
      yield* closeAttemptOfTask(ctx, task.id);
      return { slug: task.slug, id: task.id, nextOn: next };
    }
    case "review.move": {
      const review = yield* openReview(ctx, command.slug);
      if (command.on === undefined && command.every === undefined) {
        return yield* refuse("nothing-to-move", "Give `on`, `every` or both.");
      }
      const on = command.on ?? review.nextOn;
      const every = command.every === undefined ? review.every : command.every;
      // A change of rhythm alone leaves an overdue date as it is: the review is still owed.
      if (command.on !== undefined) yield* checkNotPassed(ctx, command.on);
      yield* checkMonthDay(on, every);
      yield* sql`
        UPDATE schedules
        SET next_on = ${on}, every = ${every?.count ?? null}, unit = ${every?.unit ?? null}
        WHERE task_id = ${review.task.id}
      `;
      return { slug: review.task.slug, id: review.task.id, nextOn: on };
    }
    case "review.end": {
      const words = yield* needWords(command.words, "Stopping a review");
      const { task } = yield* openReview(ctx, command.slug);
      const experiments = yield* sql<TaskRow>`
        SELECT tasks.* FROM links JOIN tasks ON tasks.id = links.target_id
        WHERE links.task_id = ${task.id} AND links.kind = 'parent'
          AND tasks.kind = 'experiment' AND tasks.state != 'done'
      `;
      for (const experiment of experiments) {
        if ((yield* owedReviews(ctx, experiment.id)).length === 1) {
          return yield* refuse(
            "last-review",
            `"${task.slug}" is the only review planned for "${experiment.slug}", which is still on. Plan another with review.add, or end the experiment first.`,
          );
        }
      }
      yield* sql`UPDATE schedules SET end_words = ${words} WHERE task_id = ${task.id}`;
      yield* closeTask(ctx, task.id);
      return { slug: task.slug, id: task.id };
    }
  }
});
