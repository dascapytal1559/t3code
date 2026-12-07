import { assert, it } from "@effect/vitest";
import { EventId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { ensureForkSchema } from "../persistence/forkSchema.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectStore from "./ProjectStore.ts";

it.layer(ProjectStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)))(
  "ProjectStoreV2",
  (it) => {
    it.effect("keeps pin and archive times and tracked folders across later updates", () =>
      Effect.gen(function* () {
        const projects = yield* ProjectStore.ProjectStoreV2;
        const projectId = ProjectId.make("project-organized");
        const at = "2026-03-24T00:00:00.000Z";
        const event = { aggregateKind: "project", aggregateId: projectId, occurredAt: at } as const;
        const meta = { commandId: null, causationEventId: null, correlationId: null, metadata: {} };
        const trackedFolders = [{ path: "/tmp/project-shared", name: "Shared" }];
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 1,
          eventId: EventId.make("event-organized-created"),
          type: "project.created",
          payload: {
            projectId,
            title: "Organized",
            workspaceRoot: "/tmp/project-organized",
            defaultModelSelection: null,
            scripts: [],
            createdAt: at,
            updatedAt: at,
          },
        });
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 2,
          eventId: EventId.make("event-organized-pinned"),
          type: "project.meta-updated",
          payload: { projectId, pinnedAt: at, archivedAt: at, trackedFolders, updatedAt: at },
        });
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 3,
          eventId: EventId.make("event-organized-renamed"),
          type: "project.meta-updated",
          payload: { projectId, title: "Renamed", updatedAt: at },
        });
        const project = Option.getOrNull(yield* projects.get(projectId));
        assert.strictEqual(project?.pinnedAt, at);
        assert.strictEqual(project?.archivedAt, at);
        assert.deepStrictEqual(project?.trackedFolders, trackedFolders);
      }),
    );

    it.effect("turns an old cache-expiry size floor into the cache-expiry choice", () =>
      Effect.gen(function* () {
        const projects = yield* ProjectStore.ProjectStoreV2;
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-03-24T00:00:00.000Z";
        const create = (id: string, sequence: number) =>
          projects.apply({
            sequence,
            eventId: EventId.make(`event-${id}`),
            aggregateKind: "project",
            aggregateId: ProjectId.make(id),
            occurredAt: at,
            commandId: null,
            causationEventId: null,
            correlationId: null,
            metadata: {},
            type: "project.created",
            payload: {
              projectId: ProjectId.make(id),
              title: id,
              workspaceRoot: `/tmp/${id}`,
              defaultModelSelection: null,
              scripts: [],
              createdAt: at,
              updatedAt: at,
            },
          });
        yield* create("project-floor", 1);
        yield* create("project-no-floor", 2);
        yield* sql`ALTER TABLE projection_projects DROP COLUMN clear_after_quiet_json`;
        yield* sql`ALTER TABLE projection_projects ADD COLUMN cold_clear_min_tokens INTEGER`;
        yield* sql`
          UPDATE projection_projects SET cold_clear_min_tokens = 60000
          WHERE project_id = 'project-floor'
        `;

        yield* ensureForkSchema();

        const clearAfterQuiet = (id: string) =>
          projects
            .getShell(ProjectId.make(id))
            .pipe(Effect.map((shell) => Option.getOrNull(shell)?.clearAfterQuiet));
        assert.strictEqual(yield* clearAfterQuiet("project-floor"), "cache");
        assert.strictEqual(yield* clearAfterQuiet("project-no-floor"), null);
        const columns = yield* sql<{ readonly name: string }>`
          PRAGMA table_info(projection_projects)
        `;
        assert.isFalse(columns.some(({ name }) => name === "cold_clear_min_tokens"));
        yield* projects.apply({
          sequence: 3,
          eventId: EventId.make("event-project-floor-minutes"),
          aggregateKind: "project",
          aggregateId: ProjectId.make("project-floor"),
          occurredAt: at,
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.meta-updated",
          payload: {
            projectId: ProjectId.make("project-floor"),
            clearAfterQuiet: 10,
            updatedAt: at,
          },
        });
        assert.strictEqual(yield* clearAfterQuiet("project-floor"), 10);
      }),
    );

    it.effect(
      "finds a Windows workspace root in any letter case, preferring the exact spelling",
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectStore.ProjectStoreV2;
          const at = "2026-03-24T00:00:00.000Z";
          const create = (id: string, workspaceRoot: string, sequence: number) =>
            projects.apply({
              sequence,
              eventId: EventId.make(`event-case-${id}`),
              aggregateKind: "project",
              aggregateId: ProjectId.make(id),
              occurredAt: at,
              commandId: null,
              causationEventId: null,
              correlationId: null,
              metadata: {},
              type: "project.created",
              payload: {
                projectId: ProjectId.make(id),
                title: id,
                workspaceRoot,
                defaultModelSelection: null,
                scripts: [],
                createdAt: at,
                updatedAt: at,
              },
            });
          const owner = (workspaceRoot: string) =>
            projects
              .findActiveByWorkspaceRoot(workspaceRoot)
              .pipe(Effect.map((row) => Option.getOrNull(row)?.projectId ?? null));

          assert.strictEqual(yield* owner("C:\\Work\\Repo"), null);
          yield* create("case-drive", "C:\\Work\\Repo", 1);
          yield* create("case-unc", "\\\\server\\Share\\Repo", 2);
          yield* create("case-posix", "/tmp/Case-Repo", 3);
          assert.strictEqual(yield* owner("C:\\Work\\Repo"), "case-drive");
          assert.strictEqual(yield* owner("c:\\work\\repo"), "case-drive");
          assert.strictEqual(yield* owner("\\\\SERVER\\share\\repo"), "case-unc");
          assert.strictEqual(yield* owner("C:\\Work\\Other"), null);
          assert.strictEqual(yield* owner("/tmp/case-repo"), null);
          // Rows already stored in two spellings each keep their own exact match.
          yield* create("case-drive-lower", "c:\\work\\repo", 4);
          assert.strictEqual(yield* owner("c:\\work\\repo"), "case-drive-lower");
          assert.strictEqual(yield* owner("C:\\Work\\Repo"), "case-drive");
        }),
    );
  },
);
