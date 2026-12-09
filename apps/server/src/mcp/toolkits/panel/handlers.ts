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

const SECRET_FOLDER = /(^|[\\/])(\.ssh|\.gnupg|\.aws|Keychains)([\\/]|$)/i;
const SECRET_FILE =
  /(^|[\\/])(\.env(\..*)?|\.netrc|\.pgpass|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)(_sk)?|[^\\/]*\.(pem|key|p12|pfx|kdbx|keychain|keychain-db))$/i;

/**
 * Reads the file as the side panel's viewer will, so a refusal here is one a clicked link
 * would meet. Secret locations are refused too, and every refusal reads the same, so the
 * tool cannot tell an agent whether a file exists.
 */
const assertPanelCanOpen = Effect.fn("mcp.assertPanelCanOpen")(function* (
  cwd: string,
  path: string,
) {
  const cannotOpen = refused(`T3 Code cannot open \`${path}\` in the side panel.`);
  if (SECRET_FOLDER.test(path) || SECRET_FILE.test(path)) return yield* cannotOpen;
  const fileSystem = yield* WorkspaceFileSystem.WorkspaceFileSystem;
  const opens = yield* fileSystem.readFile({ cwd, relativePath: path, allowMissing: true }).pipe(
    Effect.map((result) => result.exists !== false),
    // The viewer shows images, PDFs and other binary files itself.
    Effect.catchTags({ WorkspaceBinaryFileError: () => Effect.succeed(true) }),
    Effect.orElseSucceed(() => false),
  );
  if (!opens) return yield* cannotOpen;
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
