import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  type Citation,
  isProviderNativeSubagentThread,
} from "@t3tools/contracts";
import {
  collectAssistantCitations,
  withAssistantCitationComment,
} from "@t3tools/shared/assistantCitations";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { assistantCitationDraftInsertion } from "../../lib/composerContext";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { citeCommentVoiceKey } from "../../state/cite-comment-voice-key";
import { crewReplyDraftKey } from "../../state/crew-reply-draft-key";
import { clearPendingCite, readPendingCite } from "../../state/pending-cite";
import { queuedEditDraftKey } from "../../state/queued-edit-draft-key";
import { useQueuedRunEdit } from "../../state/queued-run-edit";
import {
  captureComposerDraftInsertion,
  getComposerDraftSnapshot,
  insertComposerDraftText,
} from "../../state/use-composer-drafts";
import { useSelectedThreadPendingRequests } from "../../state/use-thread-detail";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { useCrewReplyCoordinator } from "./useCrewReplyCoordinator";

/**
 * Fork: puts the quote a thread is citing into the draft as a chip. The quote stays open: the
 * caller closes it or opens the next one. False, with the reason shown, when it does not fit.
 */
export function finalizePendingCite(threadKey: string, draftKey: string | null): boolean {
  const cite = readPendingCite(threadKey);
  if (cite === null) return true;
  if (draftKey === null) return false;
  const target = captureComposerDraftInsertion(draftKey);
  const insertion = assistantCitationDraftInsertion(
    target,
    withAssistantCitationComment(cite.citation, cite.comment),
  );
  if (!insertion.fits || cite.comment.trim().length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH) {
    Dialog.alert(
      m(msg("Could not add quote")),
      m(msg("This comment would make the message too long to send. Shorten the comment or draft.")),
    );
    return false;
  }
  insertComposerDraftText(draftKey, insertion.value, target);
  return true;
}

/**
 * Fork: the tick on a quote cited outside its thread's screen: the quote goes into the draft and
 * closes. Returns how many quotes the draft now holds, to tell the user who cannot see it, which
 * with no quote open is the draft as it stands; null, with the quote left open and the reason
 * shown, when it did not fit.
 */
export function addPendingCiteToDraft(threadKey: string, draftKey: string): number | null {
  if (!finalizePendingCite(threadKey, draftKey)) return null;
  clearPendingCite(threadKey);
  return collectAssistantCitations(getComposerDraftSnapshot(draftKey).text).length;
}

/** Fork: whether a quote can start being cited into the draft; says why when it cannot. */
export function citationFitsDraft(draftKey: string, citation: Citation): boolean {
  if (assistantCitationDraftInsertion(captureComposerDraftInsertion(draftKey), citation).fits) {
    return true;
  }
  Dialog.alert(
    m(msg("Could not add quote")),
    m(
      msg(
        "This quote would make the message too long to send. Shorten the draft or select less text.",
      ),
    ),
  );
  return false;
}

/**
 * Fork: the draft a quote cited outside the thread's own screen lands in, which is the one that
 * screen's message box shows: the reply to FirstMate in a worker's thread, the queued message
 * being edited, else the thread's draft. Null for a thread with no message box.
 */
export function useThreadCiteDraftKey(thread: EnvironmentThreadShell | null): string | null {
  const requests = useSelectedThreadPendingRequests();
  const coordinator = useCrewReplyCoordinator(
    thread,
    (requests?.approvals.length ?? 0) > 0 || (requests?.userInputs.length ?? 0) > 0,
  );
  const threadKey = thread === null ? null : scopedThreadKey(thread.environmentId, thread.id);
  const queuedRunEdit = useQueuedRunEdit(threadKey);
  if (thread === null || threadKey === null || isProviderNativeSubagentThread(thread.source)) {
    return null;
  }
  if (coordinator !== null) return crewReplyDraftKey(threadKey);
  return queuedRunEdit === null ? threadKey : queuedEditDraftKey(threadKey, queuedRunEdit.runId);
}

/**
 * Fork: whether a dictation into the draft a quote would join, or into the open quote's comment,
 * is still writing there, so a new quote must wait. Read from the voice state the hook publishes:
 * the session object never changes, so the React Compiler keeps what a render read off it.
 */
export function useCiteDictationPending(
  threadKey: string | null,
  draftKey: string | null,
): boolean {
  const { isBusy, ownerKey } = useGlobalVoiceInput();
  if (!isBusy || ownerKey === null) return false;
  return (
    ownerKey === draftKey || (threadKey !== null && ownerKey === citeCommentVoiceKey(threadKey))
  );
}
