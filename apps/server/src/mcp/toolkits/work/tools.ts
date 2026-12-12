import {
  OrchestratorMcpFailure,
  WorkItemStatus,
  WorkReadResult,
  WorkReportResult,
} from "@t3tools/contracts";
import { ReportFields } from "@t3tools/work-engine/commands";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as WorkAttempts from "../../../work/WorkAttempts.ts";
import * as WorkRecord from "../../../work/WorkRecord.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/**
 * Fork: the agent door to the work record. FirstMate's hold rules still live in its scripts, so
 * an agent reads the record, and a worker reports on its own task; every other change goes
 * through `t3 work`.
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

const WorkReportTool = Tool.make("t3_work_report", {
  description:
    'Tell the work record where your task stands, as the worker firstmate started for it. `state`: `working` (with `wait` while you wait: `{kind: "external", until}` on something outside, such as CI or a review, with the ISO time to look again; `{kind: "captain"}` on the captain, such as a board or a question only he can answer), `blocked` (you cannot go on without help; `key` names the handoff), `needs-decision` (a call only the captain can make), `done` (ready to land: `commit`, and `switchOns` if any) or `failed`. `line`: one line saying it. Every state but `working` asks firstmate at once; a report it already has changes nothing. Report when where you stand changes. With no turn running and no wait reported for 10 minutes, you are nudged once; the next time, firstmate is asked about you.',
  parameters: Schema.Struct(ReportFields),
  success: WorkReportResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    WorkAttempts.WorkAttempts,
  ],
})
  .annotate(Tool.Title, "Report to the work record")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.workersOnly);

export const WorkToolkit = Toolkit.make(WorkReadTool, WorkReportTool);
