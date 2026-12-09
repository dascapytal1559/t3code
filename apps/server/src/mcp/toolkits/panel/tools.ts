import {
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as WorkspaceFileSystem from "../../../workspace/WorkspaceFileSystem.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** Fork: lets an agent put a file up in the user's side panel, such as a morning report. */
const PanelOpenFileTool = Tool.make("t3_panel_open_file", {
  description:
    "Open a file in a thread's side panel in T3 Code, in the viewer a clicked file link uses. Omit `threadId` for this thread. Held on the thread, so an app that opens it later shows the file too. A newer call replaces the last; the user's own panel changes win until the next. Pass `path: null` to clear the held file, so apps stop opening it.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: Schema.optional(ThreadId),
    path: Schema.NullOr(TrimmedNonEmptyString).annotate({
      description: "Absolute path of the file, or null to clear the held file.",
    }),
  }),
  success: Schema.Struct({ threadId: ThreadId, path: Schema.NullOr(Schema.String) }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    WorkspaceFileSystem.WorkspaceFileSystem,
    SecureRandom.SecureRandom,
  ],
})
  .annotate(Tool.Title, "Open a file in the side panel")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false);

export const PanelToolkit = Toolkit.make(PanelOpenFileTool);
