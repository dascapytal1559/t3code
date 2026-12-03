import {
  COMPOSER_CONTEXT_MAX_RECORDS,
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { expandAssistantCitationsForProvider } from "@t3tools/shared/assistantCitations";
import { isSlashCommand } from "@t3tools/shared/composerTrigger";

import { queuedRunsInDeliveryOrder } from "./QueuedRunOrder.ts";

// Fork experiment: a message queued while its sender's last queued message still waits joins
// that message, so the agent reads both in one turn. To drop it, remove this module and its use
// in `Orchestrator.dispatchMessage`.

type FoldableContent = Pick<
  OrchestrationV2ConversationMessage,
  "text" | "attachments" | "context" | "creationSource"
> &
  Partial<
    Pick<
      OrchestrationV2ConversationMessage,
      | "notification"
      | "delegatedCompletion"
      | "scheduledTaskId"
      | "idleCompaction"
      | "crewNote"
      | "workflowScript"
    >
  >;

type Sender = Pick<
  OrchestrationV2ConversationMessage,
  "createdBy" | "senderThreadId" | "linkedSender"
>;

/**
 * Prose a person sent from a client or an agent sent through MCP. Commands, wakes, guest words
 * and T3's or a provider's own messages keep their own turn.
 */
export function isFoldableQueuedContent(message: FoldableContent): boolean {
  return (
    (message.creationSource === "web" ||
      message.creationSource === "mobile" ||
      message.creationSource === "mcp") &&
    message.notification === undefined &&
    message.delegatedCompletion === undefined &&
    message.scheduledTaskId === undefined &&
    message.idleCompaction === undefined &&
    message.crewNote === undefined &&
    message.workflowScript !== true &&
    message.context?.guest === undefined &&
    !isSlashCommand({ text: message.text, attachments: [] })
  );
}

const sameSender = (left: Sender, right: Sender) =>
  left.createdBy === right.createdBy &&
  left.senderThreadId === right.senderThreadId &&
  left.linkedSender?.environmentId === right.linkedSender?.environmentId &&
  left.linkedSender?.threadId === right.linkedSender?.threadId;

const runTakesPlainTurn = (run: OrchestrationV2Run) =>
  run.status === "queued" &&
  run.outputSchema === undefined &&
  run.freshContext !== true &&
  run.sourcePlanRef === undefined &&
  run.restartContinuationOfRunId === undefined &&
  run.manualContinuationOfRunId === undefined &&
  run.usageLimitContinuationOfRunId === undefined &&
  run.steerFollowUpOfRunId === undefined &&
  run.steerWhenReadyRunId === undefined &&
  // A parent's follow-up tracks its task's runs by id, so a run that carries one keeps its own.
  run.delegatedTaskId === undefined;

/**
 * The queued run a new plain message from `sender` joins: the last queued message the agent will
 * read, when it is the same sender's plain message. Automatic wakes queue beside messages, so they
 * neither take a fold nor stand in its way. A steer the provider has not read yet can still come
 * back as a queued turn behind that message, so nothing joins it until the steer is read.
 */
export function queuedMessageFoldTarget(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages" | "turnItems">,
  sender: Sender,
):
  | { readonly run: OrchestrationV2Run; readonly message: OrchestrationV2ConversationMessage }
  | undefined {
  if (
    projection.turnItems.some(
      (item) =>
        item.type === "user_message" &&
        item.status === "pending" &&
        (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer"),
    )
  ) {
    return undefined;
  }
  const messagesById = new Map(projection.messages.map((message) => [message.id, message]));
  const last = queuedRunsInDeliveryOrder(projection).findLast((run) => {
    const message = messagesById.get(run.userMessageId);
    return message?.notification === undefined && message?.delegatedCompletion === undefined;
  });
  const message = last === undefined ? undefined : messagesById.get(last.userMessageId);
  if (
    last === undefined ||
    message === undefined ||
    !runTakesPlainTurn(last) ||
    !isFoldableQueuedContent(message) ||
    !sameSender(message, sender)
  ) {
    return undefined;
  }
  return { run: last, message };
}

/**
 * The queued message's text, files and context followed by the new message's. Undefined when
 * the joined message would exceed a per-message limit, so the new one queues on its own.
 */
export function foldQueuedMessageContent(
  queued: Pick<OrchestrationV2ConversationMessage, "text" | "attachments" | "context">,
  incoming: Pick<OrchestrationV2ConversationMessage, "text" | "attachments" | "context">,
): Pick<OrchestrationV2ConversationMessage, "text" | "attachments" | "context"> | undefined {
  const attachmentIds = new Set(queued.attachments.map((attachment) => attachment.id));
  const attachments = [
    ...queued.attachments,
    ...incoming.attachments.filter((attachment) => !attachmentIds.has(attachment.id)),
  ];
  if (getProviderAttachmentLimitError(attachments) !== undefined) return undefined;
  const contextIds = new Set((queued.context?.records ?? []).map((record) => record.contextId));
  const records = [
    ...(queued.context?.records ?? []),
    ...(incoming.context?.records ?? []).filter((record) => !contextIds.has(record.contextId)),
  ];
  if (records.length > COMPOSER_CONTEXT_MAX_RECORDS) return undefined;
  const text = [queued.text.trimEnd(), incoming.text.trimStart()]
    .filter((part) => part.length > 0)
    .join("\n\n");
  if (expandAssistantCitationsForProvider(text).length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
    return undefined;
  }
  return {
    text,
    attachments,
    ...(queued.context === undefined && incoming.context === undefined
      ? {}
      : {
          context: {
            version: 1 as const,
            ...(incoming.context?.listening === true ? { listening: true as const } : {}),
            records,
          },
        }),
  };
}
