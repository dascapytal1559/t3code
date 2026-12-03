import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope } from "../../state/session";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { setThreadComposerError } from "../../state/thread-composer-error";
import { environmentThreadShells } from "../../state/threads";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
} from "../../state/use-composer-drafts";
import { environmentConnectedAtom } from "../../state/use-remote-environment-registry";

/**
 * Sends the reply box of an agent whose thread is not on screen, so voice mode works from the home
 * and with the phone locked there. The thread screen's own send stands in while it is open; this
 * is its plain path: the words and their context go out, queued behind a turn still running.
 * False when nothing went out, including a draft holding files, which only the screen uploads.
 */
export async function sendVoiceReply(threadRef: ScopedThreadRef, draftKey: string) {
  const thread = appAtomRegistry.get(environmentThreadShells.threadShellAtom(threadRef));
  if (thread === null) return false;
  const connected = appAtomRegistry.get(environmentConnectedAtom(thread.environmentId));
  if (connected && !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
    return false;
  }
  const draft = getComposerDraftSnapshot(draftKey);
  const text = draft.text.trim();
  if (text.length === 0 || draft.attachments.length > 0) return false;
  const metadata = makeQueuedMessageMetadata();
  const queued = enqueueThreadOutboxMessage({
    environmentId: thread.environmentId,
    threadId: thread.id,
    messageId: MessageId.make(metadata.messageId),
    commandId: CommandId.make(metadata.commandId),
    text,
    attachments: [],
    context: draft.context,
    modelSelection: draft.modelSelection ?? thread.modelSelection,
    runtimeMode: draft.runtimeMode ?? thread.runtimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    ...(threadRuntimeIsActive(thread.runtime) ? { dispatchMode: "queue" as const } : {}),
    createdAt: metadata.createdAt,
  });
  clearComposerDraftContent(draftKey);
  try {
    await queued;
    return true;
  } catch (error) {
    await mergeComposerDraftContent(draftKey, {
      text: draft.text,
      context: draft.context,
      attachments: [],
    }).catch(() => undefined);
    setThreadComposerError(
      scopedThreadKey(thread.environmentId, thread.id),
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}
