import {
  appendCodexArtifactTemplateUsePrompt,
  type CodexArtifactTemplate,
} from "@t3tools/shared/codexArtifactTemplates";
import type { RefObject } from "react";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { useStableCallback } from "../../lib/useStableCallback";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";

export function useArtifactTemplateInsertion(input: {
  readonly repliesToCoordinator: boolean;
  readonly composerDraftKey: string | null;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
}): ((template: CodexArtifactTemplate) => void) | undefined {
  const { composerDraftKey, editorRef } = input;
  const insert = useStableCallback((template: CodexArtifactTemplate) => {
    const draftMessage =
      composerDraftKey === null ? "" : getComposerDraftSnapshot(composerDraftKey).text;
    const nextDraft = appendCodexArtifactTemplateUsePrompt(draftMessage, template);
    if (nextDraft !== draftMessage) input.onChangeDraftMessage(nextDraft);
    requestAnimationFrame(() => {
      editorRef.current?.focus();
      editorRef.current?.setSelection({ start: nextDraft.length, end: nextDraft.length });
    });
  });
  return input.repliesToCoordinator ? undefined : insert;
}
