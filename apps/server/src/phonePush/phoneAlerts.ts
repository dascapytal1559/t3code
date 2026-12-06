import type { OrchestrationV2Run, OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { AgentAwarenessPhase } from "@t3tools/shared/agentAwareness";
import { markdownPlainText } from "@t3tools/shared/markdownPlainText";

const isAttention = (phase: AgentAwarenessPhase | null | undefined) =>
  phase === "waiting_for_approval" || phase === "waiting_for_input";
const isTerminal = (phase: AgentAwarenessPhase | null | undefined) =>
  phase === "completed" || phase === "failed";

/**
 * Which alert a thread's phase change raises, after upstream's relay policy: a thread newly
 * waiting on the user, or a run newly finished or failed. `previous` is undefined until the server
 * has seen the thread; a first sighting may still ask for the user, but never reports an ending
 * it did not watch. A marked thread's endings come from its runs instead (`runEndAlert`).
 */
export function phaseAlert(input: {
  readonly previous: AgentAwarenessPhase | null | undefined;
  readonly next: AgentAwarenessPhase | null;
  readonly marked: boolean;
  readonly stateAlerts: boolean;
}): "attention" | "ending" | null {
  if (!input.marked && !input.stateAlerts) return null;
  if (isAttention(input.next) && !isAttention(input.previous)) return "attention";
  if (
    input.stateAlerts &&
    !input.marked &&
    isTerminal(input.next) &&
    input.previous !== undefined &&
    !isTerminal(input.previous)
  ) {
    return "ending";
  }
  return null;
}

/** A finished reply, as opposed to streaming text or narration between tool calls. */
export function completedReplyText(item: OrchestrationV2TurnItem): string | null {
  if (item.type !== "assistant_message") return null;
  if (item.streaming || item.status !== "completed" || item.phase === "commentary") return null;
  const text = item.text.trim();
  return text.length === 0 ? null : text;
}

/**
 * What a marked thread's ended run pushes: its last reply as plain text (a banner shows no
 * Markdown), or word of a failure. A run the user stopped, or T3's own new-session note, pushes
 * nothing.
 */
export function runEndAlert(input: {
  readonly run: Pick<OrchestrationV2Run, "status">;
  readonly reply: string | null;
  readonly sessionRotation: boolean;
}): { readonly body: string } | null {
  if (input.sessionRotation) return null;
  if (input.run.status === "failed") return { body: "The run failed." };
  if (input.run.status !== "completed" || input.reply === null) return null;
  return { body: markdownPlainText(input.reply) || input.reply };
}
