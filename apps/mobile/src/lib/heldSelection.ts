/** Fork: a rectangle of selected text, in the coordinates of the Markdown block it sits in. */
export interface SelectionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A cited selection, kept so it can stay marked while its quote waits in the composer. */
export interface HeldSelection {
  /** The block's size when the selection was read; its rects mean nothing once the text reflows. */
  readonly width: number;
  readonly height: number;
  readonly rects: ReadonlyArray<SelectionRect>;
}

/** The text on each side of a selection, in the view it was made in: enough to tell it from a passage like it. */
export interface SelectionContext {
  readonly before: string;
  readonly after: string;
}

/** What the platform can say of a selection as it is cited; each part is null where it cannot. */
export interface TextSelectionReading {
  readonly held: HeldSelection | null;
  readonly context: SelectionContext | null;
}

const SAME_LINE_OVERLAP = 0.5;
const JOIN_GAP = 2;

/**
 * One rectangle per run of selected text on a line. The system reports a rect per style run, so
 * a selection across bold or code text arrives in touching pieces; drawn translucent, each seam
 * would show as a darker stripe.
 */
export function mergeSelectionRects(
  rects: ReadonlyArray<SelectionRect>,
): ReadonlyArray<SelectionRect> {
  const merged: SelectionRect[] = [];
  // `filter` copies, so the sort leaves the caller's list alone. Hermes lacks toSorted.
  const ordered = rects
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const rect of ordered) {
    const index = merged.findIndex((line) => {
      const overlap =
        Math.min(line.y + line.height, rect.y + rect.height) - Math.max(line.y, rect.y);
      return (
        overlap >= SAME_LINE_OVERLAP * Math.min(line.height, rect.height) &&
        rect.x <= line.x + line.width + JOIN_GAP &&
        line.x <= rect.x + rect.width + JOIN_GAP
      );
    });
    const line = merged[index];
    if (!line) {
      merged.push(rect);
      continue;
    }
    const x = Math.min(line.x, rect.x);
    const y = Math.min(line.y, rect.y);
    merged[index] = {
      x,
      y,
      width: Math.max(line.x + line.width, rect.x + rect.width) - x,
      height: Math.max(line.y + line.height, rect.y + rect.height) - y,
    };
  }
  return merged;
}

/** The selection to keep marked, or null when the block is not laid out as it was read. */
export function heldSelectionAtSize(
  held: HeldSelection,
  size: { readonly width: number; readonly height: number } | null,
): ReadonlyArray<SelectionRect> | null {
  if (
    size === null ||
    Math.abs(held.width - size.width) > 0.5 ||
    Math.abs(held.height - size.height) > 0.5
  ) {
    return null;
  }
  return held.rects;
}

/**
 * What to hold of a selection read from a block of the given size: its merged rects, or null
 * when none of them lies in the block, as when the selection belongs to some other text.
 */
export function holdSelection(
  rects: ReadonlyArray<SelectionRect>,
  size: { readonly width: number; readonly height: number },
): HeldSelection | null {
  const inside = mergeSelectionRects(rects).filter(
    (rect) =>
      rect.x + rect.width > 0 &&
      rect.y + rect.height > 0 &&
      rect.x < size.width &&
      rect.y < size.height,
  );
  return inside.length === 0 ? null : { width: size.width, height: size.height, rects: inside };
}
