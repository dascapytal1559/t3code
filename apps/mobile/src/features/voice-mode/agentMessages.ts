import type { EnvironmentThread } from "@t3tools/client-runtime/state/shell";

export interface AgentMessage {
  readonly id: string;
  readonly markdown: string;
}

type VisibleItem = EnvironmentThread["projection"]["visibleTurnItems"][number];

/** A reply of this thread's own agent that has finished arriving: not a subagent's, not history carried in from a fork. */
function finishedAgentMessage(row: VisibleItem): AgentMessage | null {
  const { item } = row;
  if (
    row.visibility !== "local" ||
    item.type !== "assistant_message" ||
    item.parentItemId !== null ||
    item.streaming ||
    item.text.trim().length === 0
  ) {
    return null;
  }
  return { id: item.messageId, markdown: item.text };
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
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const message = finishedAgentMessage(rows[index]!);
        if (message === null) continue;
        latest ??= message;
        if (seen.has(message.id)) break;
        seen.add(message.id);
        if (seeded) fresh.unshift(message);
        else break;
      }
      seeded = true;
      return { fresh, latest };
    },
  };
}
