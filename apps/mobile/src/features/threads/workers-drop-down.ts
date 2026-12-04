// Roughly one card, used only until the list reports its real height.
const ROW_ESTIMATE = 76;
// The list's share of the window before it scrolls.
const MAX_WINDOW_SHARE = 0.62;

/**
 * Fork: the workers drop-down's list height. It fits the list's measured content, so a two-line
 * title or a status line is never cut off, up to its cap, beyond which the list scrolls.
 */
export function workersListHeight(input: {
  readonly rows: number;
  /** The list's content height once laid out; null before that. */
  readonly contentHeight: number | null;
  readonly windowHeight: number;
}): number {
  const content =
    input.contentHeight !== null && input.contentHeight > 0
      ? input.contentHeight
      : input.rows * ROW_ESTIMATE + 24;
  return Math.min(input.windowHeight * MAX_WINDOW_SHARE, Math.max(ROW_ESTIMATE * 2, content));
}
