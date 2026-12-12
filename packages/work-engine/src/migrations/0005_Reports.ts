import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Every list is spelled out, as in 0003 and 0004: a list that grows later rebuilds its table.
const STATEMENTS = [
  `CREATE TABLE reports (
    id INTEGER PRIMARY KEY,
    attempt_id TEXT NOT NULL REFERENCES attempts(id),
    at TEXT NOT NULL,
    door TEXT NOT NULL CHECK (door IN ('agent', 'cli')),
    state TEXT NOT NULL
      CHECK (state IN ('working', 'blocked', 'needs-decision', 'done', 'failed')),
    line TEXT NOT NULL CHECK (length(line) > 0),
    key TEXT CHECK (length(key) > 0),
    commit_sha TEXT CHECK (length(commit_sha) > 0),
    switch_ons TEXT CHECK (length(switch_ons) > 0),
    wait_kind TEXT CHECK (wait_kind IN ('external', 'captain')),
    wait_until TEXT,
    CHECK (wait_kind IS NULL OR state = 'working'),
    CHECK ((wait_until IS NOT NULL) = (wait_kind IS 'external'))
  ) STRICT`,
  `CREATE INDEX reports_by_attempt ON reports(attempt_id, id)`,
  `ALTER TABLE attempts ADD COLUMN t3_state TEXT CHECK (t3_state IN (
    'running', 'asking', 'continuing', 'usage-limit', 'snoozed', 'idle', 'archived', 'gone'
  ))`,
  `ALTER TABLE attempts ADD COLUMN t3_since TEXT
    CHECK ((t3_since IS NULL) = (t3_state IS NULL))`,
  `ALTER TABLE attempts ADD COLUMN t3_until TEXT
    CHECK ((t3_until IS NOT NULL) = (t3_state IS NOT NULL AND t3_state IN ('usage-limit', 'snoozed')))`,
  `ALTER TABLE attempts ADD COLUMN lapsed_since TEXT`,
  `ALTER TABLE attempts ADD COLUMN nudged_since TEXT
    CHECK (nudged_since IS NULL OR lapsed_since IS NOT NULL)`,
  `CREATE TABLE requests_5 (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL
      CHECK (kind IN ('invariant', 'attempt-lost', 'promise', 'follow-up', 'report')),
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
  `INSERT INTO requests_5 (
    id, kind, key, task_id, detail, opened_at, resolved_at, resolution, due_at, fell_due_at,
    leased_to_generation, claimed_at
  ) SELECT
    id, kind, key, task_id, detail, opened_at, resolved_at, resolution, due_at, fell_due_at,
    leased_to_generation, claimed_at
  FROM requests`,
  `DROP TABLE requests`,
  `ALTER TABLE requests_5 RENAME TO requests`,
  `CREATE UNIQUE INDEX requests_one_open_per_key ON requests(kind, key) WHERE resolved_at IS NULL`,
  `CREATE INDEX requests_next_due ON requests(due_at)
    WHERE resolved_at IS NULL AND due_at IS NOT NULL AND fell_due_at IS NULL`,
];

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of STATEMENTS) yield* sql.unsafe(statement);
});
