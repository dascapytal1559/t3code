import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { isAbsolutePath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";

import { threadWorkspaceRoot } from "../../../project/threadWorkspaceRoot.ts";
import * as WorkspaceFileSystem from "../../../workspace/WorkspaceFileSystem.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  dispatchFailure,
  newCommandId,
  readCaller,
  resolveThreadId,
  threadNotFound,
  unavailable,
} from "../../threadAccess.ts";
import { PanelToolkit } from "./tools.ts";

const refused = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/**
 * Reads the file as the side panel's viewer will, so a refusal here is one a clicked link
 * would meet: T3's own state files, network paths outside the thread's folder, folders.
 */
const assertPanelCanOpen = Effect.fn("mcp.assertPanelCanOpen")(function* (
  cwd: string,
  path: string,
) {
  const fileSystem = yield* WorkspaceFileSystem.WorkspaceFileSystem;
  const exists = yield* fileSystem.readFile({ cwd, relativePath: path, allowMissing: true }).pipe(
    Effect.map((result) => result.exists !== false),
    Effect.catch((error) => {
      switch (error._tag) {
        // The viewer shows images, PDFs and other binary files itself.
        case "WorkspaceBinaryFileError":
          return Effect.succeed(true);
        case "WorkspacePathNotFileError":
          return Effect.fail(refused(`\`${path}\` is not a file.`));
        case "WorkspaceFileSystemOperationError":
          return Effect.fail(
            refused(
              `T3 Code cannot read \`${path}\`: ${error.cause instanceof Error ? error.cause.message : String(error.cause)}`,
            ),
          );
        case "WorkspacePathOutsideRootError":
        case "WorkspaceFilePathEscapeError":
          return Effect.fail(
            refused(`\`${path}\` is not a file the side panel may open, as a file link could not.`),
          );
      }
    }),
  );
  if (!exists) return yield* refused(`No file exists at \`${path}\`.`);
});

export const layer = McpToolAccess.toLayer(PanelToolkit, {
  t3_panel_open_file: McpToolAccess.writesThreads(
    (params) => [params.threadId],
    ({ threadId, path }) =>
      Effect.gen(function* () {
        if (path !== null && !isAbsolutePath(path)) {
          return yield* refused(`Pass an absolute path, not \`${path}\`.`);
        }
        const context = yield* readCaller();
        const targetId = yield* resolveThreadId(context, threadId);
        const shell = yield* context.threads
          .getThreadShell(targetId)
          .pipe(Effect.mapError(unavailable));
        if (shell === null || shell.deletedAt !== null) {
          return yield* threadNotFound(
            context.threads,
            context.scope,
            targetId,
            "The thread was not found.",
          );
        }
        if (path !== null) {
          const cwd = yield* threadWorkspaceRoot(targetId);
          if (cwd === undefined) {
            return yield* refused(
              "This thread has no folder, so its side panel cannot show files.",
            );
          }
          yield* assertPanelCanOpen(cwd, path);
        }
        yield* context.threads
          .dispatch({
            type: "thread.metadata.update",
            commandId: yield* newCommandId(),
            threadId: targetId,
            panelFile: path,
          })
          .pipe(Effect.mapError(dispatchFailure));
        return { threadId: targetId, path };
      }),
  ),
});
