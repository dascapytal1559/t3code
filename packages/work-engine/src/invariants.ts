import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

const RULES = ["done-still-waiting", "blocker-missing", "blocker-loop", "idea-in-flight"] as const;
type Rule = (typeof RULES)[number];

/** Whether a request's key is one the check opens, and so one it may resolve. */
export const isRuleKey = (key: string): boolean => RULES.some((rule) => key.startsWith(`${rule}:`));

export interface Violation {
  /** Stable across runs, so one finding opens one request. */
  readonly key: string;
  readonly rule: Rule;
  readonly taskId: number;
  readonly slug: string;
  readonly detail: string;
}

interface Found {
  readonly id: number;
  readonly slug: string;
  readonly extra: string | null;
}

/**
 * What the tables' own constraints cannot say. A finding means a command let something through
 * or the import carried it in; either way someone has to look.
 */
export const findViolations = Effect.fn("WorkEngine.findViolations")(function* (
  sql: SqlClient.SqlClient,
) {
  const rules: ReadonlyArray<readonly [Rule, (row: Found) => string, ReadonlyArray<Found>]> = [
    [
      "done-still-waiting",
      (row) => `"${row.slug}" is done but still has an open ${row.extra}.`,
      yield* sql<Found>`
        SELECT tasks.id, tasks.slug, 'question' AS extra FROM tasks
        JOIN decisions ON decisions.task_id = tasks.id AND decisions.state = 'open'
        WHERE tasks.state = 'done'
        UNION ALL
        SELECT tasks.id, tasks.slug, 'wait (' || waits.kind || ')' AS extra FROM tasks
        JOIN waits ON waits.task_id = tasks.id AND waits.cleared_at IS NULL
        WHERE tasks.state = 'done'
      `,
    ],
    [
      "blocker-missing",
      (row) => `"${row.slug}" is blocked by "${row.extra}", which is not in the record.`,
      yield* sql<Found>`
        SELECT tasks.id, tasks.slug, links.target_slug AS extra FROM links
        JOIN tasks ON tasks.id = links.task_id
        WHERE links.kind = 'blocked-by' AND links.target_id IS NULL AND tasks.state != 'done'
      `,
    ],
    [
      "blocker-loop",
      (row) => `"${row.slug}" waits on itself through its blockers.`,
      yield* sql<Found>`
        WITH RECURSIVE chain(origin, id) AS (
          SELECT links.task_id, links.target_id FROM links
          JOIN tasks ON tasks.id = links.task_id AND tasks.state != 'done'
          WHERE links.kind = 'blocked-by' AND links.target_id IS NOT NULL
          UNION
          SELECT chain.origin, links.target_id FROM chain
          JOIN links ON links.task_id = chain.id
          WHERE links.kind = 'blocked-by' AND links.target_id IS NOT NULL
        )
        SELECT tasks.id, tasks.slug, NULL AS extra FROM chain
        JOIN tasks ON tasks.id = chain.origin WHERE chain.id = chain.origin
      `,
    ],
    [
      "idea-in-flight",
      (row) => `"${row.slug}" is in flight but is an idea, which never starts.`,
      yield* sql<Found>`
        SELECT id, slug, NULL AS extra FROM tasks WHERE state = 'in_flight' AND kind = 'idea'
      `,
    ],
  ];
  return rules.flatMap(([rule, detail, rows]) =>
    rows.map((row): Violation => ({
      key: `${rule}:${row.id}${row.extra === null ? "" : `:${row.extra}`}`,
      rule,
      taskId: row.id,
      slug: row.slug,
      detail: detail(row),
    })),
  );
});
