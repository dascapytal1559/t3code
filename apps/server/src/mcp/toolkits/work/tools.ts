import { OrchestratorMcpFailure, WorkItemStatus, WorkReadResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as WorkRecord from "../../../work/WorkRecord.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/**
 * Fork: the agent door to the work record. Read-only in this phase: FirstMate's hold rules
 * still live in its scripts, so every change goes through them and `t3 work`.
 */
const WorkReadTool = Tool.make("t3_work_read", {
  description:
    "Read the work record: the user's tasks, why each one waits, and the questions put to the user. `view`: `summary` (counts, ready work not started, the oldest question waiting on the user, work started and landed per night), `items` (open tasks, optionally one `status`, at most `limit`, 50) or `task` (one task in full by `slug`). Read-only.",
  parameters: Schema.Struct({
    view: Schema.Literals(["summary", "items", "task"]),
    status: Schema.optional(WorkItemStatus),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))),
    slug: Schema.optional(Schema.String.check(Schema.isMinLength(1))),
  }),
  success: WorkReadResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, WorkRecord.WorkRecord],
})
  .annotate(Tool.Title, "Read the work record")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

export const WorkToolkit = Toolkit.make(WorkReadTool);
