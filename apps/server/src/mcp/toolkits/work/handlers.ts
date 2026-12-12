import { OrchestratorMcpFailure, type WorkReadError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as WorkAttempts from "../../../work/WorkAttempts.ts";
import * as WorkRecord from "../../../work/WorkRecord.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { WorkToolkit } from "./tools.ts";

const failed = (error: WorkReadError) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.detail });

export const layer = McpToolAccess.toLayer(WorkToolkit, {
  t3_work_read: McpToolAccess.reads(({ view, status, limit = 50, slug }) =>
    Effect.gen(function* () {
      const record = yield* WorkRecord.WorkRecord;
      if (view === "task") {
        if (slug === undefined) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Pass `slug`: the task's name, as `items` lists it.",
          });
        }
        return { task: yield* record.task(slug).pipe(Effect.mapError(failed)) };
      }
      const page = yield* record.view.pipe(Effect.mapError(failed));
      if (view === "summary") {
        return { summary: { health: page.health, counts: page.counts, check: page.check } };
      }
      const items = page.items.filter((item) => status === undefined || item.status === status);
      return { items: items.slice(0, limit), total: items.length };
    }),
  ),
  t3_work_report: McpToolAccess.actsAsCaller((report) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "Reporting");
      const attempts = yield* WorkAttempts.WorkAttempts;
      return yield* attempts.report(thread.threadId, report).pipe(
        Effect.catchTags({
          WorkRefused: (refused) =>
            Effect.fail(
              new OrchestratorMcpFailure({ code: "invalid_request", message: refused.detail }),
            ),
          WorkReadError: (error) => Effect.fail(failed(error)),
        }),
      );
    }),
  ),
});
