import {
  WORK_EXPERIMENT_OUTCOMES,
  WORK_REPEAT_UNITS,
  WORK_SWITCH_STATES,
  WORK_TASK_KINDS,
} from "@t3tools/contracts/work";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { DATE, list } from "./checks.ts";

const STATEMENTS = [
  // A CHECK cannot be edited, and rebuilding the table would drop it, which deletes every link,
  // wait and question through their foreign keys. Swapping the one column touches nothing else.
  `ALTER TABLE tasks ADD COLUMN kind_2 TEXT CHECK (kind_2 IN (${list(WORK_TASK_KINDS)}))`,
  `UPDATE tasks SET kind_2 = kind`,
  `ALTER TABLE tasks DROP COLUMN kind`,
  `ALTER TABLE tasks RENAME COLUMN kind_2 TO kind`,
  `CREATE TABLE experiment_terms (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    now TEXT NOT NULL CHECK (length(now) > 0 AND instr(now, char(10)) = 0),
    words TEXT NOT NULL CHECK (length(words) > 0),
    set_at TEXT NOT NULL,
    ended_at TEXT,
    outcome TEXT CHECK (outcome IN (${list(WORK_EXPERIMENT_OUTCOMES)})),
    end_words TEXT CHECK (length(end_words) > 0),
    CHECK ((outcome IS NULL) = (end_words IS NULL)),
    CHECK (outcome IS NULL OR ended_at IS NOT NULL)
  ) STRICT`,
  `CREATE UNIQUE INDEX experiment_terms_one_current ON experiment_terms(task_id)
    WHERE ended_at IS NULL`,
  `CREATE INDEX experiment_terms_by_task ON experiment_terms(task_id, id)`,
  `CREATE TABLE experiment_switches (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    path TEXT NOT NULL CHECK (path GLOB '/?*' OR path GLOB '~/?*'),
    must TEXT NOT NULL CHECK (must IN (${list(WORK_SWITCH_STATES)})),
    text TEXT CHECK (length(text) > 0)
  ) STRICT`,
  `CREATE INDEX experiment_switches_by_task ON experiment_switches(task_id, id)`,
  // When a task is next due. Nothing here is about reviews: any repeating work can hang off it.
  `CREATE TABLE schedules (
    task_id INTEGER PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    every INTEGER CHECK (every > 0),
    unit TEXT CHECK (unit IN (${list(WORK_REPEAT_UNITS)})),
    next_on TEXT NOT NULL CHECK (next_on ${DATE}),
    end_words TEXT CHECK (length(end_words) > 0),
    CHECK ((every IS NULL) = (unit IS NULL))
  ) STRICT`,
  `CREATE TABLE schedule_runs (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES schedules(task_id) ON DELETE CASCADE,
    planned_on TEXT CHECK (planned_on ${DATE}),
    ran_on TEXT NOT NULL CHECK (ran_on ${DATE}),
    recorded_at TEXT NOT NULL,
    found TEXT NOT NULL CHECK (length(found) > 0)
  ) STRICT`,
  `CREATE INDEX schedule_runs_by_task ON schedule_runs(task_id, id)`,
];

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of STATEMENTS) yield* sql.unsafe(statement);
});
