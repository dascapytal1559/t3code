import { OrchestratorMcpFailure, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PhonePushService from "../../../phonePush/PhonePushService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** Fork: pushes from this server to the user's phones, signed with the user's own APNs key. */
const NotifyPhoneTool = Tool.make("notify_phone", {
  description:
    "Send a notification to the user's phone now, such as a briefing, a reminder or a nudge they asked for. A tap opens `threadId`, this thread by default. Don't use it to report ordinary progress.",
  parameters: Schema.Struct({
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
    body: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)).annotate({
      description: "The words to show; long text is cut on the lock screen.",
    }),
    threadId: Schema.optionalKey(ThreadId),
  }),
  success: Schema.Struct({
    delivered: Schema.Int,
    failures: Schema.Array(Schema.Struct({ device: Schema.String, reason: Schema.String })),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    PhonePushService.PhonePushService,
  ],
})
  .annotate(Tool.Title, "Notify the user's phone")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const PhoneToolkit = Toolkit.make(NotifyPhoneTool);
