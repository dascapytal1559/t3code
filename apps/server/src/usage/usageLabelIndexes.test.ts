import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../persistence/Migrations.ts";
import { crewReplyCondition, FM_TASK_ID, NATIVE_ID } from "./usageLabelIndexes.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("usageLabelIndexes", (it) => {
  it.effect("serves each label pass lookup from its index, past payloads that are not JSON", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES ('m', 't', 'user', 0, '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z', '{not json')
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads (thread_id, project_id, title,
          default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
        VALUES ('t', 'p', 't', 'codex', 'full-access', 'default',
          '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z', '{not json')
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_provider_threads
          (provider_thread_id, thread_id, provider, status, updated_at, payload_json)
        VALUES ('pt', 't', 'codex', 'active', '2026-11-30T00:00:00.000Z', '{not json')
      `;

      const planOf = (query: string) =>
        sql
          .unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${query}`, ['["x"]'])
          .pipe(Effect.map((rows) => rows.map((row) => row.detail).join(" | ")));
      const replies = yield* planOf(`
        SELECT message.message_id FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_threads AS thread
          ON thread.thread_id = message.thread_id
        WHERE message.role = 'user' AND message.created_at < '2027'
          AND message.thread_id IN (SELECT value FROM json_each(?))
          AND ${crewReplyCondition("message")}
      `);
      assert.include(replies, "USING INDEX usage_messages_crew_reply_idx");
      const own = yield* planOf(`
        SELECT ${NATIVE_ID} FROM orchestration_v2_projection_provider_threads
        WHERE json_valid(payload_json) AND ${NATIVE_ID} IN (SELECT value FROM json_each(?))
      `);
      assert.include(own, "USING INDEX usage_provider_threads_native_idx");
      const tasks = yield* planOf(`
        SELECT thread_id FROM orchestration_v2_projection_threads
        WHERE json_valid(payload_json) AND ${FM_TASK_ID} IN (SELECT value FROM json_each(?))
      `);
      assert.include(tasks, "USING INDEX usage_threads_fm_task_idx");
    }),
  );
});
