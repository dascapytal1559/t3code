import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export {
  applyPendingThreadOrder,
  computeThreadMoveAvailability,
  createPendingThreadOrder,
  createThreadMovePlanner,
  reconcilePendingThreadOrder,
  threadDropLifecycle,
  threadOrderAfterMove,
  type OrderRow,
  type PendingThreadOrder,
  type ThreadMoveAvailability,
} from "@t3tools/client-runtime/state/thread-order";
import type { ThreadMoveDestination as SharedThreadMoveDestination } from "@t3tools/client-runtime/state/thread-order";

// Fork: no Settled shelf, so a move never targets "settled".
export type ThreadMoveDestination =
  | Extract<SharedThreadMoveDestination, string>
  | (Exclude<SharedThreadMoveDestination, string> & { readonly section?: "pinned" | "active" });

// Fork: upstream's Snoozed splits into Scheduled (a wake time) and Parked (none), and there is no Settled.
export type ThreadDragSection = "pinned" | "active" | "scheduled" | "parked";

export function threadDragAction(
  source: ThreadDragSection,
  destination: ThreadDragSection,
  resolve: MessageResolver = m,
) {
  if (destination === "scheduled" || destination === "parked") return null;
  if (source === destination) return resolve(msg({ context: "verb, thread action" })`Reorder`);
  if (destination === "pinned") return resolve(msg({ context: "verb, thread action" })`Pin`);
  if (source === "pinned") return resolve(msg({ context: "verb, thread action" })`Unpin`);
  if (source === "parked") return resolve(msg({ context: "verb, thread action" })`Unpark`);
  return resolve(msg({ context: "verb, thread action" })`Unsnooze`);
}
