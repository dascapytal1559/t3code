import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type {
  DecisionRow,
  ExperimentSwitchRow,
  ExperimentTermRow,
  LinkRow,
  ScheduleRow,
  ScheduleRunRow,
  TaskRow,
  WaitRow,
} from "../model.ts";
import { asOldTask } from "./experimentNotes.ts";
import {
  ARCHIVE_PREAMBLE,
  BACKLOG_PREAMBLE,
  BACKLOG_SECTIONS,
  DONE_KEEP,
  renderItem,
} from "./grammar.ts";
import { backlogItem, type BodyPlanEntry, type TagHint } from "./render.ts";

interface ExportRow extends TaskRow {
  readonly source: "backlog" | "archive" | null;
  readonly archive_section: number | null;
  readonly archived_on: string | null;
  readonly trailing_blank: number | null;
  readonly tag: string | null;
  readonly body: string | null;
}

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const group = <Row extends { readonly task_id: number }>(rows: ReadonlyArray<Row>) => {
  const groups = new Map<number, Array<Row>>();
  for (const row of rows) {
    const list = groups.get(row.task_id);
    if (list === undefined) groups.set(row.task_id, [row]);
    else list.push(row);
  }
  return groups;
};

/**
 * The record as the two Markdown files FirstMate's backlog tool reads: the way back. An item
 * untouched since the import comes out byte for byte; anything else in the tool's standard form.
 */
export const exportBacklog = Effect.fn("WorkEngine.exportBacklog")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tasks = yield* sql<ExportRow>`
    SELECT tasks.*, layout.source, layout.archive_section, layout.archived_on,
           layout.trailing_blank, layout.tag, layout.body
    FROM tasks LEFT JOIN import_layout AS layout ON layout.task_id = tasks.id
    ORDER BY tasks.rank, tasks.id
  `;
  const links = group(yield* sql<LinkRow>`SELECT * FROM links ORDER BY task_id, seq`);
  const decisions = group(yield* sql<DecisionRow>`SELECT * FROM decisions ORDER BY task_id, id`);
  const waits = group(yield* sql<WaitRow>`SELECT * FROM waits ORDER BY task_id, id`);
  const terms = group(yield* sql<ExperimentTermRow>`SELECT * FROM experiment_terms ORDER BY id`);
  const switches = group(
    yield* sql<ExperimentSwitchRow>`SELECT * FROM experiment_switches ORDER BY id`,
  );
  const schedules = group(yield* sql<ScheduleRow>`SELECT * FROM schedules`);
  const runs = group(yield* sql<ScheduleRunRow>`SELECT * FROM schedule_runs ORDER BY id`);

  const render = Effect.fnUntraced(function* (task: ExportRow) {
    const hints = yield* Effect.all({
      tag: task.tag === null ? Effect.succeed(null) : decodeJson(task.tag),
      body: task.body === null ? Effect.succeed(null) : decodeJson(task.body),
    }).pipe(Effect.orDie);
    const item = backlogItem(
      {
        ...asOldTask(task, waits.get(task.id) ?? [], {
          terms: terms.get(task.id) ?? [],
          switches: switches.get(task.id) ?? [],
          schedule: schedules.get(task.id)?.[0],
          runs: runs.get(task.id) ?? [],
        }),
        links: links.get(task.id) ?? [],
        decisions: decisions.get(task.id) ?? [],
      },
      {
        tag: hints.tag as TagHint | null,
        body: hints.body as ReadonlyArray<BodyPlanEntry> | null,
      },
    );
    return renderItem(item, task.trailing_blank ?? 0);
  });
  // A section the old tool wrote ends on a blank line; an item added since has none of its own.
  const section = Effect.fnUntraced(function* (header: string, rows: ReadonlyArray<ExportRow>) {
    const lines = [header];
    for (const task of rows) lines.push(...(yield* render(task)));
    const last = rows[rows.length - 1];
    if (last === undefined || (last.source === null && lines[lines.length - 1] !== "")) {
      lines.push("");
    }
    return lines;
  });

  const archived = tasks.filter((task) => task.state === "done" && task.source === "archive");
  const finished = tasks.filter((task) => task.state === "done" && task.source !== "archive");
  // The old tool keeps the newest few finished items in the backlog and archives the rest.
  const newestFirst = [...finished].sort(
    (left, right) =>
      (right.closed_on ?? "").localeCompare(left.closed_on ?? "") || right.rank - left.rank,
  );
  const kept = new Set(newestFirst.slice(0, DONE_KEEP).map((task) => task.id));
  const spilled = newestFirst.slice(DONE_KEEP).reverse();

  const backlog = [...BACKLOG_PREAMBLE];
  for (const [header, state] of BACKLOG_SECTIONS) {
    const rows = tasks.filter((task) =>
      state === "done" ? kept.has(task.id) : task.state === state,
    );
    backlog.push(...(yield* section(header, rows)));
  }

  const sections = new Map<number, Array<ExportRow>>();
  for (const task of archived) {
    const list = sections.get(task.archive_section!);
    if (list === undefined) sections.set(task.archive_section!, [task]);
    else list.push(task);
  }
  const archive: Array<string> = [];
  for (const rows of [...sections.entries()].sort(([left], [right]) => left - right)) {
    archive.push(...(yield* section(`## Archived ${rows[1][0]!.archived_on}`, rows[1])));
  }
  for (const task of spilled) {
    archive.push(...(yield* section(`## Archived ${task.closed_on}`, [task])));
  }
  return {
    backlog: `${backlog.join("\n")}\n`,
    archive: archive.length === 0 ? "" : `${[...ARCHIVE_PREAMBLE, ...archive].join("\n")}\n`,
  };
});
