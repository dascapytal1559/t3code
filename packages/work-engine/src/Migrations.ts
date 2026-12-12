import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import Migration0001 from "./migrations/0001_Record.ts";
import Migration0002 from "./migrations/0002_Experiments.ts";
import Migration0003 from "./migrations/0003_Attempts.ts";
import Migration0004 from "./migrations/0004_Seat.ts";
import Migration0005 from "./migrations/0005_Reports.ts";

const MIGRATIONS = [
  [1, "Record", Migration0001],
  [2, "Experiments", Migration0002],
  [3, "Attempts", Migration0003],
  [4, "Seat", Migration0004],
  [5, "Reports", Migration0005],
] as const;

/** The newest schema this build reads and writes. */
export const SCHEMA_VERSION = Math.max(...MIGRATIONS.map(([id]) => id));

export class WorkSchemaNewerError extends Schema.TaggedError<WorkSchemaNewerError>()(
  "WorkSchemaNewerError",
  { recorded: Schema.Number, supported: Schema.Number },
) {
  override get message(): string {
    return `The work record is at schema ${this.recorded}, and this build only knows schema ${this.supported}. Install the newer build of the work record's program. Nothing was changed.`;
  }
}

/** The schema version the file is at; 0 for a file with no record yet. */
export const recordedSchemaVersion = Effect.fn("WorkMigrations.recordedSchemaVersion")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    const ledger = yield* sql`
      SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'work_migrations'
    `;
    if (ledger.length === 0) return 0;
    const rows = yield* sql<{ readonly id: number | null }>`
      SELECT MAX(id) AS id FROM work_migrations
    `;
    return rows[0]?.id ?? 0;
  },
);

export class WorkSchemaBehindError extends Schema.TaggedError<WorkSchemaBehindError>()(
  "WorkSchemaBehindError",
  { recorded: Schema.Number, supported: Schema.Number },
) {
  override get message(): string {
    return `The work record is at schema ${this.recorded}, and this build reads schema ${this.supported}. Start the work record's program to bring the record up to date. Nothing was changed.`;
  }
}

/**
 * Brings the file to this build's schema, one transaction per migration. `beforeMigration`
 * runs first for a file that already holds a record, so a backup precedes each change.
 */
export const migrate = Effect.fn("WorkMigrations.migrate")(function* <E = never, R = never>(
  beforeMigration?: (fromVersion: number) => Effect.Effect<unknown, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const recorded = yield* recordedSchemaVersion();
  if (recorded > SCHEMA_VERSION) {
    return yield* new WorkSchemaNewerError({ recorded, supported: SCHEMA_VERSION });
  }
  for (const [id, name, run] of MIGRATIONS) {
    if (id <= recorded) continue;
    if (id > 1 && beforeMigration !== undefined) yield* beforeMigration(id - 1);
    const appliedAt = DateTime.formatIso(yield* DateTime.now);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        // The program and a command can both open a fresh file: whoever comes second finds it done.
        if (id <= (yield* recordedSchemaVersion())) return;
        yield* sql`
          CREATE TABLE IF NOT EXISTS work_migrations (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
          ) STRICT
        `;
        yield* run;
        yield* sql`
          INSERT INTO work_migrations (id, name, applied_at) VALUES (${id}, ${name}, ${appliedAt})
        `;
      }),
    );
  }
  return SCHEMA_VERSION;
});
