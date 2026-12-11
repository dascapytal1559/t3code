import { WORK_TASK_KINDS, WORK_TASK_STATES, WORK_WAIT_KINDS } from "@t3tools/contracts/work";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { DECISION_MODES, LINK_KINDS, REQUEST_KINDS, WORK_DOORS } from "../model.ts";

const list = (values: ReadonlyArray<string>) => values.map((value) => `'${value}'`).join(", ");
const DATE = "GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";

// The closed lists are written into the CHECKs as literals: a list that grows needs a migration.
const STATEMENTS = [
  `CREATE TABLE projects (
    key TEXT PRIMARY KEY CHECK (length(key) > 0),
    created_at TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL CHECK (slug GLOB '[A-Za-z0-9]*' AND slug NOT GLOB '*[^A-Za-z0-9._-]*'),
    title TEXT NOT NULL CHECK (length(title) > 0 AND instr(title, char(10)) = 0),
    kind TEXT CHECK (kind IN (${list(WORK_TASK_KINDS)})),
    project TEXT REFERENCES projects(key),
    state TEXT NOT NULL CHECK (state IN (${list(WORK_TASK_STATES)})),
    priority INTEGER CHECK (priority BETWEEN 0 AND 4),
    rank INTEGER NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    opened_on TEXT CHECK (opened_on ${DATE}),
    closed_on TEXT CHECK (closed_on ${DATE}),
    CHECK (state = 'done' OR closed_on IS NULL)
  ) STRICT`,
  `CREATE UNIQUE INDEX tasks_one_open_per_slug ON tasks(slug) WHERE state != 'done'`,
  `CREATE INDEX tasks_by_slug ON tasks(slug, id)`,
  `CREATE INDEX tasks_by_state ON tasks(state, rank)`,
  `CREATE TABLE links (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (${list(LINK_KINDS)})),
    target_slug TEXT NOT NULL,
    target_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    reason TEXT,
    seq INTEGER NOT NULL,
    UNIQUE (task_id, kind, target_slug),
    CHECK (target_id IS NULL OR target_id != task_id)
  ) STRICT`,
  `CREATE INDEX links_by_target ON links(target_id)`,
  `CREATE TABLE waits (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (${list(WORK_WAIT_KINDS)})),
    reason TEXT,
    until TEXT CHECK (until ${DATE}),
    set_at TEXT,
    parked_at TEXT,
    words TEXT,
    cleared_at TEXT
  ) STRICT`,
  `CREATE UNIQUE INDEX waits_one_active_per_kind ON waits(task_id, kind) WHERE cleared_at IS NULL`,
  `CREATE TABLE decisions (
    id INTEGER PRIMARY KEY,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('open', 'answered', 'closed')),
    question TEXT,
    asked_at TEXT,
    origin TEXT,
    status_key TEXT,
    status_key_task TEXT,
    new_question TEXT,
    put_off_at TEXT,
    defer_until TEXT CHECK (defer_until ${DATE}),
    answer_kind TEXT CHECK (answer_kind IN ('words', 'evidence')),
    answer TEXT,
    selected TEXT,
    answered_at TEXT,
    digest TEXT,
    mode TEXT CHECK (mode IN (${list(DECISION_MODES)})),
    recorded_by TEXT,
    closed_at TEXT,
    CHECK ((state = 'answered') = (answer IS NOT NULL)),
    CHECK ((answer IS NULL) = (answer_kind IS NULL)),
    CHECK (state = 'closed' OR closed_at IS NULL),
    CHECK ((status_key IS NULL) = (status_key_task IS NULL))
  ) STRICT`,
  `CREATE UNIQUE INDEX decisions_one_open_per_task ON decisions(task_id) WHERE state = 'open'`,
  `CREATE INDEX decisions_by_task ON decisions(task_id, id)`,
  `CREATE TABLE requests (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN (${list(REQUEST_KINDS)})),
    key TEXT NOT NULL CHECK (length(key) > 0),
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    detail TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    resolved_at TEXT,
    resolution TEXT,
    CHECK ((resolved_at IS NULL) = (resolution IS NULL))
  ) STRICT`,
  `CREATE UNIQUE INDEX requests_one_open_per_key ON requests(kind, key) WHERE resolved_at IS NULL`,
  `CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    door TEXT NOT NULL CHECK (door IN (${list(WORK_DOORS)})),
    actor TEXT NOT NULL,
    request_id TEXT NOT NULL UNIQUE CHECK (length(request_id) > 0),
    command TEXT NOT NULL,
    payload TEXT NOT NULL CHECK (json_valid(payload)),
    result TEXT NOT NULL CHECK (json_valid(result))
  ) STRICT`,
  `CREATE INDEX events_by_command ON events(command, seq)`,
  `CREATE TRIGGER events_no_update BEFORE UPDATE ON events
    BEGIN SELECT RAISE(ABORT, 'work events are append-only'); END`,
  `CREATE TRIGGER events_no_delete BEFORE DELETE ON events
    BEGIN SELECT RAISE(ABORT, 'work events are append-only'); END`,
  // Only the Markdown export reads this: what the old format shows and the record has no use for.
  `CREATE TABLE import_layout (
    task_id INTEGER PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('backlog', 'archive')),
    archive_section INTEGER,
    archived_on TEXT CHECK (archived_on ${DATE}),
    trailing_blank INTEGER NOT NULL DEFAULT 0 CHECK (trailing_blank >= 0),
    tag TEXT CHECK (tag IS NULL OR json_valid(tag)),
    body TEXT CHECK (body IS NULL OR json_valid(body)),
    CHECK ((source = 'archive') = (archive_section IS NOT NULL)),
    CHECK ((source = 'archive') = (archived_on IS NOT NULL))
  ) STRICT`,
];

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of STATEMENTS) yield* sql.unsafe(statement);
});
