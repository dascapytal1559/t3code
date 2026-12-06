import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH, type AssistantCitation } from "@t3tools/contracts";
import {
  collectAssistantCitations,
  withAssistantCitationComment,
} from "@t3tools/shared/assistantCitations";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { assistantCitationDraftInsertion } from "../../lib/composerContext";
import { citeCommentVoiceKey } from "../../state/cite-comment-voice-key";
import { clearPendingCite, readPendingCite } from "../../state/pending-cite";
import {
  captureComposerDraftInsertion,
  getComposerDraftSnapshot,
  insertComposerDraftText,
} from "../../state/use-composer-drafts";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";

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
 * Fork: a quote finished from outside its thread's screen (voice mode): the quote goes into the
 * draft and closes. Returns how many quotes the draft now holds; null, with the quote left open,
 * when it did not fit.
 */
export function addPendingCiteToDraft(threadKey: string, draftKey: string): number | null {
  if (readPendingCite(threadKey) === null || !finalizePendingCite(threadKey, draftKey)) return null;
  clearPendingCite(threadKey);
  return collectAssistantCitations(getComposerDraftSnapshot(draftKey).text).length;
}

/** Fork: whether a quote can start being cited into the draft; says why when it cannot. */
export function citationFitsDraft(draftKey: string, citation: AssistantCitation): boolean {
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
