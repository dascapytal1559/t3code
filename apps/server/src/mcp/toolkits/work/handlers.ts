import {
  OrchestratorMcpFailure,
  type WorkReadError,
  type WorkTaskDetail,
} from "@t3tools/contracts";
import { showTask, type TaskDetail, workView } from "@t3tools/work-engine/queries";
import * as Effect from "effect/Effect";

import * as WorkAttempts from "../../../work/WorkAttempts.ts";
import * as WorkRecord from "../../../work/WorkRecord.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { WorkToolkit } from "./tools.ts";

const failed = (error: WorkReadError) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.detail });

const detailOf = (task: TaskDetail): WorkTaskDetail => ({
  slug: task.slug,
  title: task.title,
  kind: task.kind,
  project: task.project,
  status: task.status,
  state: task.state,
  priority: task.priority,
  openedOn: task.openedOn,
  closedOn: task.closedOn,
  reasons: task.reasons,
  notes: task.notes,
  links: task.links,
  questions: task.decisions.map(({ state, question, askedAt, answer, answeredAt }) => ({
    state,
    question,
    askedAt,
    answer,
    answeredAt,
  })),
  ...(task.experiment === undefined ? {} : { experiment: task.experiment }),
  ...(task.review === undefined ? {} : { review: task.review }),
});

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
        const task = yield* record.read(showTask(slug)).pipe(Effect.mapError(failed));
        return { task: task === undefined ? null : detailOf(task) };
      }
      const page = yield* record.read(workView()).pipe(Effect.mapError(failed));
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
