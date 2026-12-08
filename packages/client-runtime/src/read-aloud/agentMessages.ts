import type { EnvironmentThread } from "../state/shell.ts";

import { isNoOpReply } from "./noOpReply.ts";

export interface AgentMessage {
  readonly id: string;
  readonly markdown: string;
  /** False when the agent was woken by something automatic and nobody asked for this aloud. */
  readonly asked: boolean;
}

type VisibleItem = EnvironmentThread["projection"]["visibleTurnItems"][number];

/**
 * Whether the message at `index` answers the user. What prompted it is the nearest message or
 * notification above it: a person's own message, or a wake-up such as a scheduled task, another
 * agent's message or a background job finishing.
 */
function answersTheUser(rows: ReadonlyArray<VisibleItem>, index: number): boolean {
  for (let at = index - 1; at >= 0; at -= 1) {
    const { item, visibility } = rows[at]!;
    if (visibility !== "local" || item.parentItemId !== null) continue;
    if (item.type === "notification") return false;
    if (item.type === "user_message") {
      return item.createdBy === "user" && item.scheduledTaskId === undefined;
    }
  }
  return true;
}

/**
 * A reply of this thread's own agent that has finished arriving: not a subagent's, not history
 * carried in from a fork, and not a no-op reply, which is not a message to voice mode at all.
 */
function finishedAgentMessage(
  rows: ReadonlyArray<VisibleItem>,
  index: number,
): AgentMessage | null {
  const row = rows[index]!;
  const { item } = row;
  if (
    row.visibility !== "local" ||
    item.type !== "assistant_message" ||
    item.parentItemId !== null ||
    item.streaming ||
    item.text.trim().length === 0 ||
    isNoOpReply(item.text)
  ) {
    return null;
  }
  return { id: item.messageId, markdown: item.text, asked: answersTheUser(rows, index) };
}

/** The thread's finished agent messages, oldest first, for reading on from one of them. */
export function finishedAgentMessages(thread: EnvironmentThread | null): AgentMessage[] {
  const rows = thread?.projection.visibleTurnItems ?? [];
  const messages: AgentMessage[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const message = finishedAgentMessage(rows, index);
    if (message !== null) messages.push(message);
  }
  return messages;
}

/** The agent's message still arriving, if any: whether it answers the user, as above. */
export function agentMessageArriving(
  thread: EnvironmentThread | null,
): { readonly asked: boolean } | null {
  const rows = thread?.projection.visibleTurnItems ?? [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const { item, visibility } = rows[index]!;
    if (
      visibility === "local" &&
      item.type === "assistant_message" &&
      item.parentItemId === null &&
      item.streaming
    ) {
      return { asked: answersTheUser(rows, index) };
    }
  }
  return null;
}

/**
 * Follows a thread and reports each agent message once, when it has finished arriving. Messages
 * already there when following starts are not reported: `latest` hands back the newest of them.
 */
export function createAgentMessageTracker() {
  const seen = new Set<string>();
  let seeded = false;
  return {
    /** The agent messages that finished since the last call, oldest first. */
    next(thread: EnvironmentThread | null): {
      readonly fresh: ReadonlyArray<AgentMessage>;
      readonly latest: AgentMessage | null;
    } {
      if (thread === null) return { fresh: [], latest: null };
      const rows = thread.projection.visibleTurnItems;
      const fresh: AgentMessage[] = [];
      let latest: AgentMessage | null = null;
      // New items land at the end, so the walk back stops at the newest message already known.
      // The first walk goes all the way, so a known message briefly missing never uncovers older ones.
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const message = finishedAgentMessage(rows, index);
        if (message === null) continue;
        latest ??= message;
        if (seen.has(message.id)) break;
        seen.add(message.id);
        if (seeded) fresh.unshift(message);
      }
      seeded = true;
      return { fresh, latest };
    },
  };
}
