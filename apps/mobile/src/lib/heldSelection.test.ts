import { describe, expect, it } from "vite-plus/test";

import { heldSelectionAtSize, holdSelection, mergeSelectionRects } from "./heldSelection";

describe("mergeSelectionRects", () => {
  it("joins the style runs of one line into one rectangle", () => {
    expect(
      mergeSelectionRects([
        { x: 10, y: 0, width: 40, height: 20 },
        { x: 50, y: 0, width: 30, height: 20 },
        { x: 80.5, y: 1, width: 20, height: 19 },
      ]),
    ).toEqual([{ x: 10, y: 0, width: 90.5, height: 20 }]);
  });

  it("keeps each line of a wrapped selection apart", () => {
    expect(
      mergeSelectionRects([
        { x: 120, y: 0, width: 200, height: 20 },
        { x: 0, y: 20, width: 320, height: 20 },
        { x: 0, y: 40, width: 64, height: 20 },
      ]),
    ).toEqual([
      { x: 120, y: 0, width: 200, height: 20 },
      { x: 0, y: 20, width: 320, height: 20 },
      { x: 0, y: 40, width: 64, height: 20 },
    ]);
  });

  it("keeps separated runs on one line apart, as in two table cells", () => {
    expect(
      mergeSelectionRects([
        { x: 0, y: 0, width: 80, height: 20 },
        { x: 160, y: 0, width: 80, height: 20 },
      ]),
    ).toHaveLength(2);
  });

  it("drops the empty rects reported for a selection's ends, in any order", () => {
    expect(
      mergeSelectionRects([
        { x: 50, y: 0, width: 30, height: 20 },
        { x: 10, y: 0, width: 0, height: 20 },
        { x: 10, y: 0, width: 40, height: 20 },
      ]),
    ).toEqual([{ x: 10, y: 0, width: 70, height: 20 }]);
  });
});

describe("heldSelectionAtSize", () => {
  const held = { width: 320, height: 96, rects: [{ x: 0, y: 0, width: 80, height: 20 }] };

  it("marks the selection while the block is the size it was read at", () => {
    expect(heldSelectionAtSize(held, { width: 320.2, height: 96 })).toBe(held.rects);
  });

  it("marks nothing once the text has reflowed, or before the block is measured", () => {
    expect(heldSelectionAtSize(held, { width: 300, height: 96 })).toBeNull();
    expect(heldSelectionAtSize(held, { width: 320, height: 116 })).toBeNull();
    expect(heldSelectionAtSize(held, null)).toBeNull();
  });
});

describe("holdSelection", () => {
  const size = { width: 320, height: 96 };

  it("holds the merged rects with the size they were read at", () => {
    expect(
      holdSelection(
        [
          { x: 10, y: 20, width: 40, height: 20 },
          { x: 50, y: 20, width: 30, height: 20 },
        ],
        size,
      ),
    ).toEqual({ ...size, rects: [{ x: 10, y: 20, width: 70, height: 20 }] });
  });

  it("holds nothing when no text is selected or the selection lies outside the block", () => {
    expect(holdSelection([], size)).toBeNull();
    expect(holdSelection([{ x: 10, y: 400, width: 40, height: 20 }], size)).toBeNull();
  });
});
