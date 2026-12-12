/** What every command needs of a task: finding it, adding it, linking it and closing it. */
import type { WorkTaskKind } from "@t3tools/contracts/work";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { extractTags } from "./backlog/grammar.ts";
import { type CommandMeta, WorkRefused } from "./commands.ts";
import type { DecisionRow, TaskRow, WaitRow } from "./model.ts";

export interface CommandContext {
  readonly sql: SqlClient.SqlClient;
  readonly meta: CommandMeta;
  /** Now, as every instant in the record is written. */
  readonly at: string;
  /** Today on the calendar, in the record's time zone. */
  readonly today: string;
  /** Today as schedules count it; see day.ts. */
  readonly day: string;
}

export type CommandResult = { readonly [key: string]: unknown };

export const refuse = (rule: string, detail: string) =>
  Effect.fail(new WorkRefused({ rule, detail }));

export const openTask = Effect.fnUntraced(function* (ctx: CommandContext, slug: string) {
  const rows = yield* ctx.sql<TaskRow>`
    SELECT * FROM tasks WHERE slug = ${slug} AND state != 'done'
  `;
  const task = rows[0];
  if (task !== undefined) return task;
  const done = yield* ctx.sql`SELECT 1 FROM tasks WHERE slug = ${slug} LIMIT 1`;
  return yield* refuse(
    "no-open-task",
    done.length > 0
      ? `"${slug}" is done. Reopen it first, or name an open task.`
      : `There is no task "${slug}". List open tasks to find its name.`,
  );
});

/** The task a slug means: the open one, else the one closed last. */
export const resolveSlug = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, slug: string) {
  const rows = yield* sql<Pick<TaskRow, "id" | "state" | "kind">>`
    SELECT id, state, kind FROM tasks WHERE slug = ${slug}
    ORDER BY (state != 'done') DESC, id DESC LIMIT 1
  `;
  return rows[0];
});

export const nextRank = Effect.fnUntraced(function* (ctx: CommandContext) {
  const rows = yield* ctx.sql<{ readonly rank: number }>`
    SELECT COALESCE(MAX(rank), 0) + 1 AS rank FROM tasks
  `;
  return rows[0]!.rank;
});

// The export keeps an imported item's old layout only while its notes and holds are untouched.
export const dropLayoutHints = (ctx: CommandContext, taskId: number) =>
  ctx.sql`UPDATE import_layout SET tag = NULL, body = NULL WHERE task_id = ${taskId}`;

export const activeWaits = (ctx: CommandContext, taskId: number) =>
  ctx.sql<WaitRow>`SELECT * FROM waits WHERE task_id = ${taskId} AND cleared_at IS NULL`;

export const openDecision = Effect.fnUntraced(function* (ctx: CommandContext, taskId: number) {
  const rows = yield* ctx.sql<DecisionRow>`
    SELECT * FROM decisions WHERE task_id = ${taskId} AND state = 'open'
  `;
  return rows[0];
});

// A title that ends in something the old format reads as a tag would change on the way back.
export const checkTitle = (title: string) =>
  extractTags(title).title === title
    ? Effect.void
    : refuse(
        "title-reads-as-tag",
        `The title ends in text the Markdown backlog reads as a tag ("${title.slice(extractTags(title).title.length).trim()}"). Reword the end of the title.`,
      );

// A reason holding another link would read back as two links.
const checkReason = (kind: string, target: string, reason: string) => {
  const read = extractTags(`${kind}: ${target} - ${reason}`).deps;
  return read.length === 1 && read[0]!.reason === reason
    ? Effect.void
    : refuse(
        "reason-reads-as-link",
        "The reason holds text the Markdown backlog reads as another link. Reword it.",
      );
};

export const trimNotes = (notes: string) => notes.replace(/\r\n/g, "\n").replace(/\s+$/, "");

export const ensureProject = (ctx: CommandContext, project: string | null | undefined) =>
  project === null || project === undefined
    ? Effect.void
    : ctx.sql`
        INSERT INTO projects (key, created_at) VALUES (${project}, ${ctx.at})
        ON CONFLICT (key) DO NOTHING
      `;

export const addLink = Effect.fnUntraced(function* (
  ctx: CommandContext,
  task: TaskRow,
  kind: string,
  targetSlug: string,
  reason: string | null,
) {
  if (reason !== null) yield* checkReason(kind, targetSlug, reason);
  const target = yield* resolveSlug(ctx.sql, targetSlug);
  if (target === undefined) {
    return yield* refuse("no-such-target", `There is no task "${targetSlug}" to link to.`);
  }
  if (target.id === task.id) {
    return yield* refuse("links-to-itself", `"${task.slug}" cannot link to itself.`);
  }
  if (kind === "blocked-by") {
    const cycle = yield* ctx.sql`
      WITH RECURSIVE chain(id) AS (
        SELECT ${target.id}
        UNION
        SELECT links.target_id FROM links JOIN chain ON links.task_id = chain.id
        WHERE links.kind = 'blocked-by' AND links.target_id IS NOT NULL
      )
      SELECT 1 FROM chain WHERE id = ${task.id} LIMIT 1
    `;
    if (cycle.length > 0) {
      return yield* refuse(
        "blocker-cycle",
        `"${targetSlug}" already waits on "${task.slug}", so this would be a loop.`,
      );
    }
  }
  const existing = yield* ctx.sql`
    SELECT 1 FROM links
    WHERE task_id = ${task.id} AND kind = ${kind} AND target_slug = ${targetSlug}
  `;
  if (existing.length > 0) return;
  if (kind === "parent" && task.kind === "review" && target.kind === "experiment") {
    const judged = yield* ctx.sql<{ readonly slug: string }>`
      SELECT tasks.slug FROM links
      JOIN tasks ON tasks.id = links.target_id AND tasks.kind = 'experiment'
      WHERE links.task_id = ${task.id} AND links.kind = 'parent' LIMIT 1
    `;
    if (judged.length > 0) {
      return yield* refuse(
        "judges-another",
        `"${task.slug}" already judges "${judged[0]!.slug}". A review judges one experiment; add another review for "${targetSlug}".`,
      );
    }
  }
  yield* ctx.sql`
    INSERT INTO links (task_id, kind, target_slug, target_id, reason, seq)
    VALUES (
      ${task.id}, ${kind}, ${targetSlug}, ${target.id}, ${reason},
      (SELECT COALESCE(MAX(seq), 0) + 1 FROM links WHERE task_id = ${task.id})
    )
  `;
});

export const insertTask = Effect.fnUntraced(function* (
  ctx: CommandContext,
  task: {
    readonly slug: string;
    readonly title: string;
    readonly kind: WorkTaskKind;
    readonly state?: TaskRow["state"];
    readonly project?: string | undefined;
    readonly priority?: number | undefined;
    readonly notes?: string | undefined;
    readonly openedOn?: string | undefined;
  },
) {
  yield* checkTitle(task.title);
  yield* ensureProject(ctx, task.project);
  const inserted = yield* ctx.sql<TaskRow>`
    INSERT INTO tasks (slug, title, kind, project, state, priority, rank, notes, opened_on)
    VALUES (
      ${task.slug}, ${task.title}, ${task.kind}, ${task.project ?? null},
      ${task.state ?? "queued"}, ${task.priority ?? null}, ${yield* nextRank(ctx)},
      ${trimNotes(task.notes ?? "")}, ${task.openedOn ?? ctx.today}
    )
    RETURNING *
  `;
  return inserted[0]!;
});

/** Work that is finished, or back in the queue, has no worker on it. */
export const closeAttemptOfTask = Effect.fnUntraced(function* (
  ctx: CommandContext,
  taskId: number,
) {
  yield* ctx.sql`
    UPDATE attempts SET closed_at = ${ctx.at}, outcome = 'done'
    WHERE task_id = ${taskId} AND closed_at IS NULL
  `;
});

export const closeTask = Effect.fnUntraced(function* (
  ctx: CommandContext,
  taskId: number,
  closedOn: string = ctx.today,
) {
  const { sql } = ctx;
  yield* sql`
    UPDATE tasks SET state = 'done', closed_on = ${closedOn}, rank = ${yield* nextRank(ctx)}
    WHERE id = ${taskId}
  `;
  // A finished task waits on nothing, so its waits and its open question end with it.
  yield* sql`
    UPDATE waits SET cleared_at = ${ctx.at} WHERE task_id = ${taskId} AND cleared_at IS NULL
  `;
  yield* sql`
    UPDATE decisions SET state = 'closed', closed_at = ${ctx.at}
    WHERE task_id = ${taskId} AND state = 'open'
  `;
  yield* closeAttemptOfTask(ctx, taskId);
  yield* dropLayoutHints(ctx, taskId);
});
