import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
} from "@t3tools/contracts";

import * as Dialog from "../components/ui/Dialog";
import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveThreadModelSelection,
} from "../lib/modelOptions";
import type { EnvironmentRuntimeState } from "./remote-runtime-types";
import { readEnvironmentScope } from "./session";
import { enqueueThreadOutboxMessage } from "./thread-outbox";

/** Queues a standalone text command such as `/goal clear` and leaves the composer draft alone. */
export async function queueThreadCommand(input: {
  readonly thread: EnvironmentThreadShell;
  readonly runtime: EnvironmentRuntimeState | null;
  readonly text: string;
}): Promise<MessageId | null> {
  const { thread, runtime } = input;
  const connected = runtime?.connectionState === "connected";
  if (connected && !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
    return null;
  }
  // Commands belong to the thread itself, not the model or modes picked in the draft.
  const serverConfig = runtime?.serverConfig;
  const modelSelection = resolveThreadModelSelection(serverConfig, thread);
  if (connected && isModelSelectionUnavailable(serverConfig, modelSelection, thread.projectId)) {
    const { title, detail } = describeUnavailableModelSelection(
      serverConfig,
      modelSelection,
      thread.projectId,
    );
    Dialog.alert(title, detail);
    return null;
  }
  const metadata = makeQueuedMessageMetadata();
  const messageId = MessageId.make(metadata.messageId);
  await enqueueThreadOutboxMessage({
    environmentId: thread.environmentId,
    threadId: thread.id,
    messageId,
    commandId: CommandId.make(metadata.commandId),
    text: input.text,
    restoreToDraft: false,
    attachments: [],
    modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    createdAt: metadata.createdAt,
  });
  return messageId;
}
