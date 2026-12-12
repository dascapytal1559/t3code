import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { SEAT_WAKES } from "../model.ts";
import { list } from "./checks.ts";

const STATEMENTS = [
  `ALTER TABLE agents ADD COLUMN generation INTEGER NOT NULL DEFAULT 1 CHECK (generation > 0)`,
  `ALTER TABLE agents ADD COLUMN session_run TEXT CHECK (length(session_run) > 0)`,
  `ALTER TABLE agents ADD COLUMN wakes TEXT NOT NULL DEFAULT 'every-start'
    CHECK (wakes IN (${list(SEAT_WAKES)}))`,
  // The request kinds grow by rebuilding the table, spelled out as in 0003.
  `CREATE TABLE requests_4 (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('invariant', 'attempt-lost', 'promise', 'follow-up')),
    key TEXT NOT NULL CHECK (length(key) > 0),
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    detail TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    resolved_at TEXT,
    resolution TEXT,
    due_at TEXT,
    fell_due_at TEXT,
    leased_to_generation INTEGER CHECK (leased_to_generation > 0),
    claimed_at TEXT,
    CHECK ((resolved_at IS NULL) = (resolution IS NULL)),
    CHECK (fell_due_at IS NULL OR due_at IS NOT NULL),
    CHECK ((leased_to_generation IS NULL) = (claimed_at IS NULL))
  ) STRICT`,
  `INSERT INTO requests_4 (id, kind, key, task_id, detail, opened_at, resolved_at, resolution)
    SELECT id, kind, key, task_id, detail, opened_at, resolved_at, resolution FROM requests`,
  `DROP TABLE requests`,
  `ALTER TABLE requests_4 RENAME TO requests`,
  `CREATE UNIQUE INDEX requests_one_open_per_key ON requests(kind, key) WHERE resolved_at IS NULL`,
  `CREATE INDEX requests_next_due ON requests(due_at)
    WHERE resolved_at IS NULL AND due_at IS NOT NULL AND fell_due_at IS NULL`,
];

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of STATEMENTS) yield* sql.unsafe(statement);
});
