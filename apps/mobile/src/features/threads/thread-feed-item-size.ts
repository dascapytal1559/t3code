import { THREAD_WORK_ROW_MIN_HEIGHT } from "../../lib/layout";
import {
  freshSessionDividerLabel,
  isContextCompactionActivityGroup,
  isContextHandoffActivityGroup,
  type ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";

// Content-driven rows must be measured by LegendList: returning a fixed size
// makes the list skip native measurement entirely.
const TURN_FOLD_HEIGHT = 42;
const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;

export function resolveThreadFeedFixedItemSize(
  entryType: ThreadFeedEntry["type"],
): number | undefined {
  switch (entryType) {
    case "run-fold":
      return TURN_FOLD_HEIGHT;
    case "work-toggle":
      return WORK_GROUP_TOGGLE_HEIGHT;
    case "activity-group":
    case "message":
      return undefined;
  }
}

/**
 * Whether an activity group draws only its collapsed work rows, so its fixed size is exact.
 * Anything more (a card, an open row, the "New session" divider above a fresh session's note)
 * must be measured, or the row after it, often the live Working row, draws over it.
 */
export function activityGroupHasCollapsedSize(
  entry: Extract<ThreadFeedEntry, { readonly type: "activity-group" }>,
  expandedWorkRows: Readonly<Record<string, boolean>>,
): boolean {
  const first = entry.activities[0];
  return !(
    first?.projectedItem.item.type === "subagent" ||
    isContextCompactionActivityGroup(entry) ||
    isContextHandoffActivityGroup(entry) ||
    freshSessionDividerLabel(entry) !== undefined ||
    (first?.groupedToolDetail &&
      entry.activities.every((activity) => activity.workEntry.itemType === "reasoning")) ||
    entry.activities.some((activity) => activity.prominent || expandedWorkRows[activity.id])
  );
}
