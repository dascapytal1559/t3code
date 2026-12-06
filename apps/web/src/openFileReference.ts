import type { ScopedThreadRef } from "@t3tools/contracts";
import { isHostPath } from "@t3tools/shared/path";

import type { MarkdownFileLinkMeta } from "./markdown-links";
import { useRightPanelStore } from "./rightPanelStore";

/** The side panel's path for a reference: inside the workspace relative to it, else the host path. */
function fileReferencePanelPath(meta: MarkdownFileLinkMeta): string | null {
  return meta.workspaceRelativePath ?? (isHostPath(meta.filePath) ? meta.filePath : null);
}

/** Fork: chat and the rendered file view open a file reference here. */
export function openFileReference(
  threadRef: ScopedThreadRef,
  meta: MarkdownFileLinkMeta,
  panelPath: string | null = fileReferencePanelPath(meta),
) {
  if (panelPath === null) return;
  useRightPanelStore.getState().openFile(threadRef, panelPath, meta.line);
}
