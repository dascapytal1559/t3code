import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  migrate,
  recordedSchemaVersion,
  SCHEMA_VERSION,
  WorkSchemaBehindError,
  WorkSchemaNewerError,
} from "@t3tools/work-engine/Migrations";
import { instantText } from "@t3tools/work-engine/model";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

/** The work record's own file, beside T3's database and never inside it. */
export const WORK_DB_FILE = "work.sqlite";
const BACKUP_DIR = "work-backups";
const BACKUPS_KEPT = 14;
const BACKUP_NOTE = `# What these files are

Copies of the work record (\`../${WORK_DB_FILE}\`). T3 Code writes one before each change to the
record's schema and one a night, and \`t3 work backup\` writes one when asked. The newest
${BACKUPS_KEPT} are kept; older ones are removed as new ones arrive.

To go back to one: stop T3 Code, copy it over \`../${WORK_DB_FILE}\`, and remove the \`-wal\` and
\`-shm\` files beside that. Any of these copies is safe to delete.
`;

export class WorkBackupError extends Schema.TaggedError<WorkBackupError>()("WorkBackupError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The work record could not be backed up, so nothing was changed.";
  }
}

/**
 * - `serve`: the server's long-lived connection, with the disk off the main thread.
 * - `write`: one command writing while no server runs.
 * - `read`: one command reading. It never changes the disk: a home with no record yet answers
 *   from an empty one in memory, and a record on another schema is refused, not migrated.
 */
export type WorkStoreMode = "serve" | "write" | "read";

export interface WorkStore {
  readonly path: string;
  /** False when a read found no file and answers from an empty record. */
  readonly onDisk: boolean;
  /** Runs engine code against this record. */
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, SqlClient.SqlClient | DateTime.CurrentTimeZone>,
  ) => Effect.Effect<A, E>;
  /** Writes a whole copy of the record and returns where. */
  readonly backup: (label: string) => Effect.Effect<string, WorkBackupError>;
}

export type WorkStoreOpenError =
  | SqlError.SqlError
  | WorkSchemaNewerError
  | WorkSchemaBehindError
  | WorkBackupError
  | PlatformError.PlatformError;

/**
 * Opens the record in `stateDir` on a connection of its own, so its transactions never mix with
 * T3's, and (except for a read) brings its schema up to date with a backup before each change.
 */
export const open = Effect.fn("WorkStore.open")(function* (options: {
  readonly stateDir: string;
  readonly mode: WorkStoreMode;
}): Effect.fn.Return<
  WorkStore,
  WorkStoreOpenError,
  Scope.Scope | FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filename = path.join(options.stateDir, WORK_DB_FILE);
  const reading = options.mode === "read";
  const onDisk = reading ? yield* fs.exists(filename) : true;
  if (!reading) yield* fs.makeDirectory(options.stateDir, { recursive: true });
  const readonly = reading && onDisk;
  const workers = options.mode === "serve";
  const context = yield* Layer.build(
    NodeSqliteClient.layer({
      filename: onDisk ? filename : ":memory:",
      readonly,
      readerWorker: workers,
      writerWorker: workers,
      spanAttributes: { "db.name": WORK_DB_FILE, "service.name": "t3code-server" },
    }),
  );
  const sql = Context.get(context, SqlClient.SqlClient);
  const zone = DateTime.zoneMakeLocal();
  const run: WorkStore["run"] = (effect) =>
    effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(DateTime.CurrentTimeZone, zone),
    );
  // The command line and the server write from separate processes: wait, do not fail busy.
  yield* sql`PRAGMA busy_timeout = 5000`;
  yield* sql`PRAGMA foreign_keys = ON`;

  const backup: WorkStore["backup"] = Effect.fn("WorkStore.backup")(
    function* (label) {
      const directory = path.join(options.stateDir, BACKUP_DIR);
      yield* fs.makeDirectory(directory, { recursive: true });
      const note = path.join(directory, "README.md");
      if (!(yield* fs.exists(note))) yield* fs.writeFileString(note, BACKUP_NOTE);
      const stamp = instantText(yield* Clock.currentTimeMillis).replaceAll(":", "");
      const target = path.join(directory, `work-${stamp}-${label}.sqlite`);
      // VACUUM INTO refuses a file that exists, and a second copy in the same second is the same.
      if (!(yield* fs.exists(target))) yield* sql`VACUUM INTO ${target}`;
      const copies = (yield* fs.readDirectory(directory))
        .filter((name) => name.startsWith("work-") && name.endsWith(".sqlite"))
        .sort();
      for (const name of copies.slice(0, Math.max(0, copies.length - BACKUPS_KEPT))) {
        yield* fs.remove(path.join(directory, name));
      }
      return target;
    },
    Effect.mapError((cause) => new WorkBackupError({ cause })),
  );

  if (readonly) {
    const recorded = yield* run(recordedSchemaVersion());
    if (recorded > SCHEMA_VERSION) {
      return yield* new WorkSchemaNewerError({ recorded, supported: SCHEMA_VERSION });
    }
    if (recorded < SCHEMA_VERSION) {
      return yield* new WorkSchemaBehindError({ recorded, supported: SCHEMA_VERSION });
    }
  } else {
    yield* sql`PRAGMA journal_mode = WAL`;
    yield* sql`PRAGMA synchronous = NORMAL`;
    yield* run(migrate((fromVersion) => backup(`before-schema-${fromVersion + 1}`)));
  }
  return { path: filename, onDisk, run, backup };
});
