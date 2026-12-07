import type { OrchestrationV2ThreadPanelFile, ScopedThreadRef } from "@t3tools/contracts";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";
import { useEffect } from "react";

import { useRightPanelStore } from "../rightPanelStore";

/**
 * Fork: shows the file an agent held on the thread with `t3_panel_open_file`. Each request opens
 * once per client, as a clicked link to the same path would; the server keeps it for clients
 * that open the thread later.
 */
export function useAgentPanelFile(
  // Null for drafts, embedded panes and while the thread is unavailable.
  threadRef: ScopedThreadRef | null,
  panelFile: OrchestrationV2ThreadPanelFile | undefined,
  workspaceRoot: string | undefined,
) {
  const path = panelFile?.path;
  const requestId = panelFile?.requestId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies the server-held panel request to the persisted panel store once its folder is known
  useEffect(() => {
    if (threadRef === null || path === undefined || requestId === undefined) return;
    // The file viewer needs the thread's folder, and a path inside it opens as a link to it would.
    if (workspaceRoot === undefined) return;
    useRightPanelStore
      .getState()
      .openAgentFile(threadRef, workspaceRelativeFilePath(path, workspaceRoot) ?? path, requestId);
  }, [threadRef, path, requestId, workspaceRoot]);
}
