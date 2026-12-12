import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AGENT_KINDS, ATTEMPT_ORIGINS, ATTEMPT_OUTCOMES } from "../model.ts";
import { list } from "./checks.ts";

const STATEMENTS = [
  // The request kinds grow by rebuilding the table: an added column could not keep `kind` NOT NULL.
  // They are spelled out, so this migration builds the same table whatever kinds come later.
  `CREATE TABLE requests_3 (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('invariant', 'attempt-lost')),
    key TEXT NOT NULL CHECK (length(key) > 0),
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    detail TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    resolved_at TEXT,
    resolution TEXT,
    CHECK ((resolved_at IS NULL) = (resolution IS NULL))
  ) STRICT`,
  `INSERT INTO requests_3 (id, kind, key, task_id, detail, opened_at, resolved_at, resolution)
    SELECT id, kind, key, task_id, detail, opened_at, resolved_at, resolution FROM requests`,
  `DROP TABLE requests`,
  `ALTER TABLE requests_3 RENAME TO requests`,
  `CREATE UNIQUE INDEX requests_one_open_per_key ON requests(kind, key) WHERE resolved_at IS NULL`,
  `CREATE TABLE agents (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    kind TEXT NOT NULL CHECK (kind IN (${list(AGENT_KINDS)})),
    thread_id TEXT NOT NULL CHECK (length(thread_id) > 0),
    registered_at TEXT NOT NULL,
    retired_at TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX agents_one_live_per_thread ON agents(thread_id) WHERE retired_at IS NULL`,
  `CREATE UNIQUE INDEX agents_one_live_coordinator ON agents(kind)
    WHERE retired_at IS NULL AND kind = 'coordinator'`,
  // No cascade from tasks: an attempt's id is a launch's key, and a key used again would hand
  // back the old thread, so a task that ever had a worker is never deleted.
  `CREATE TABLE attempts (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    task_id INTEGER NOT NULL REFERENCES tasks(id),
    n INTEGER NOT NULL CHECK (n > 0),
    origin TEXT NOT NULL CHECK (origin IN (${list(ATTEMPT_ORIGINS)})),
    thread_id TEXT CHECK (length(thread_id) > 0),
    opened_at TEXT NOT NULL,
    bound_at TEXT,
    closed_at TEXT,
    outcome TEXT CHECK (outcome IN (${list(ATTEMPT_OUTCOMES)})),
    UNIQUE (task_id, n),
    CHECK ((thread_id IS NULL) = (bound_at IS NULL)),
    CHECK ((closed_at IS NULL) = (outcome IS NULL))
  ) STRICT`,
  `CREATE UNIQUE INDEX attempts_one_open_per_task ON attempts(task_id) WHERE closed_at IS NULL`,
  `CREATE UNIQUE INDEX attempts_one_open_per_thread ON attempts(thread_id)
    WHERE closed_at IS NULL AND thread_id IS NOT NULL`,
  `CREATE INDEX attempts_by_thread ON attempts(thread_id, id)`,
  `CREATE TABLE server_starts (
    started_at TEXT PRIMARY KEY CHECK (length(started_at) > 0),
    reconciled_at TEXT NOT NULL,
    requested INTEGER NOT NULL CHECK (requested IN (0, 1)),
    outcome TEXT NOT NULL CHECK (json_valid(outcome) AND json_type(outcome) = 'array')
  ) STRICT`,
];

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of STATEMENTS) yield* sql.unsafe(statement);
});
