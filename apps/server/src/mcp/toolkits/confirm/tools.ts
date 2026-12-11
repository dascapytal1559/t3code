import { ConfirmRequestUrl, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** Fork: the confirm card, which the owner answers with a face, a finger or a password. */
const RequestConfirmTool = Tool.make("request_confirm", {
  description:
    "Show the user the confirm card for something only they can approve, such as sending an email from the life archive. Call it as soon as a tool answers a `confirm` address. Waits for the outcome. Never confirm, reject or stop it yourself.",
  parameters: Schema.Struct({
    confirm: ConfirmRequestUrl.annotate({
      description: "The `confirm` address, or the archive's `devices` to set up a device.",
    }),
  }),
  success: Schema.Struct({
    status: Schema.Literals(["ended", "shown", "cancelled", "timed_out"]),
    outcome: Schema.optionalKey(Schema.String),
    said: Schema.optionalKey(Schema.String),
    note: Schema.optionalKey(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Ask the user to confirm")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ConfirmToolkit = Toolkit.make(RequestConfirmTool);
