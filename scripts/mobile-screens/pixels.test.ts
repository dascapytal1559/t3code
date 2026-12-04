import { describe, expect, it } from "@effect/vitest";
import { PNG } from "pngjs";

import { diffPngs, movingRegions, type Box } from "./pixels.ts";

/** A white picture with black rectangles. */
function picture(width: number, height: number, ...rects: ReadonlyArray<Box>) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  for (const rect of rects) {
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const index = (y * width + x) * 4;
        png.data[index] = 0;
        png.data[index + 1] = 0;
        png.data[index + 2] = 0;
      }
    }
  }
  return PNG.sync.write(png);
}

describe("screen pixel diff", () => {
  it("finds no change between identical pictures", () => {
    const shot = picture(60, 60, { x: 10, y: 10, width: 5, height: 5 });
    expect(diffPngs({ before: shot, after: shot })).toMatchObject({ changedPixels: 0, boxes: [] });
  });

  it("boxes a moved element once, covering where it was and where it went", () => {
    const diff = diffPngs({
      before: picture(120, 60, { x: 10, y: 10, width: 6, height: 6 }),
      after: picture(120, 60, { x: 22, y: 10, width: 6, height: 6 }),
    });
    expect(diff.changedPixels).toBe(72);
    expect(diff.boxes).toEqual([{ x: 6, y: 6, width: 24, height: 12 }]);
  });

  it("ignores an element that landed one pixel away, but not a one-pixel line that appeared", () => {
    const menu = { x: 10, y: 10, width: 20, height: 12 };
    expect(
      diffPngs({
        before: picture(60, 60, menu),
        after: picture(60, 60, { ...menu, x: 11, y: 9 }),
      }).changedPixels,
    ).toBe(0);
    expect(
      diffPngs({
        before: picture(60, 60),
        after: picture(60, 60, { x: 5, y: 40, width: 30, height: 1 }),
      }).changedPixels,
    ).toBe(30);
  });

  it("ignores a speck of a few pixels, as a glass rim renders from run to run", () => {
    const speck = { x: 30, y: 30, width: 2, height: 4 };
    expect(diffPngs({ before: picture(60, 60), after: picture(60, 60, speck) })).toMatchObject({
      changedPixels: 0,
      boxes: [],
    });
    expect(
      diffPngs({ before: picture(60, 60), after: picture(60, 60, speck), floor: 1 }).changedPixels,
    ).toBe(8);
  });

  it("keeps changes far apart in separate boxes", () => {
    const diff = diffPngs({
      before: picture(200, 60),
      after: picture(
        200,
        60,
        { x: 0, y: 0, width: 4, height: 4 },
        { x: 180, y: 50, width: 4, height: 4 },
      ),
    });
    expect(diff.boxes).toHaveLength(2);
  });

  it("ignores changes inside a mask", () => {
    const diff = diffPngs({
      before: picture(60, 60),
      after: picture(60, 60, { x: 20, y: 20, width: 10, height: 10 }),
      masks: [{ x: 18, y: 18, width: 20, height: 20 }],
    });
    expect(diff).toMatchObject({ changedPixels: 0, boxes: [] });
  });

  it("counts a size change as every pixel changed", () => {
    const diff = diffPngs({ before: picture(60, 60), after: picture(60, 80) });
    expect(diff).toMatchObject({ sizeChanged: true, changedPixels: 4800 });
  });

  it("masks what moved between two shots of one state, with a margin", () => {
    const regions = movingRegions(
      picture(120, 120, { x: 50, y: 50, width: 6, height: 6 }),
      picture(120, 120, { x: 50, y: 50, width: 12, height: 6 }),
    );
    expect(regions).toEqual([{ x: 42, y: 36, width: 36, height: 36 }]);
  });
});
