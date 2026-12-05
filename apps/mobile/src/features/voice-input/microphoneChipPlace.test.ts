import { describe, expect, it } from "vite-plus/test";

import {
  defaultMicrophoneChipPlace,
  MICROPHONE_CHIP_HEIGHT,
  type MicrophoneChipFrame,
  microphoneChipPlaceAt,
  microphoneChipTop,
  microphoneChipTopRange,
  readMicrophoneChipPlace,
} from "./microphoneChipPlace";

const portrait: MicrophoneChipFrame = {
  width: 402,
  height: 874,
  insets: { top: 62, bottom: 34, left: 0, right: 0 },
};
const landscape: MicrophoneChipFrame = {
  width: 874,
  height: 402,
  insets: { top: 0, bottom: 21, left: 62, right: 62 },
};

const onScreen = (top: number, frame: MicrophoneChipFrame) =>
  top >= frame.insets.top && top + MICROPHONE_CHIP_HEIGHT <= frame.height - frame.insets.bottom;

describe("microphone chip place", () => {
  it("settles against the side nearer the drop, at the height it was dropped", () => {
    const range = microphoneChipTopRange(portrait);
    expect(microphoneChipPlaceAt({ left: 40, top: range.min, chipWidth: 64 }, portrait)).toEqual({
      side: "left",
      height: 0,
    });
    expect(microphoneChipPlaceAt({ left: 300, top: range.max, chipWidth: 64 }, portrait)).toEqual({
      side: "right",
      height: 1,
    });
    const middle = microphoneChipPlaceAt(
      { left: 300, top: (range.min + range.max) / 2, chipWidth: 64 },
      portrait,
    );
    expect(middle.height).toBeCloseTo(0.5);
    expect(microphoneChipTop(middle.height, portrait)).toBeCloseTo((range.min + range.max) / 2);
  });

  it("keeps a chip dropped past an edge inside the safe area", () => {
    const above = microphoneChipPlaceAt({ left: -100, top: -300, chipWidth: 64 }, portrait);
    const below = microphoneChipPlaceAt({ left: 900, top: 5000, chipWidth: 64 }, portrait);
    expect(above).toEqual({ side: "left", height: 0 });
    expect(below).toEqual({ side: "right", height: 1 });
    expect(onScreen(microphoneChipTop(above.height, portrait), portrait)).toBe(true);
    expect(onScreen(microphoneChipTop(below.height, portrait), portrait)).toBe(true);
  });

  it("stays on screen, at the same share of the height, after rotation", () => {
    for (const height of [0, 0.25, 0.8, 1]) {
      const portraitTop = microphoneChipTop(height, portrait);
      const landscapeTop = microphoneChipTop(height, landscape);
      expect(onScreen(portraitTop, portrait)).toBe(true);
      expect(onScreen(landscapeTop, landscape)).toBe(true);
      expect(
        microphoneChipPlaceAt({ left: 0, top: landscapeTop, chipWidth: 64 }, landscape).height,
      ).toBeCloseTo(height);
    }
  });

  it("starts on the right, its old spot above the bottom bar", () => {
    const place = defaultMicrophoneChipPlace(portrait, 98);
    expect(place.side).toBe("right");
    expect(microphoneChipTop(place.height, portrait)).toBeCloseTo(
      portrait.height - 98 - MICROPHONE_CHIP_HEIGHT,
    );
  });

  it("reads back only a saved place, with its height held between 0 and 1", () => {
    expect(readMicrophoneChipPlace({ side: "left", height: 0.4 })).toEqual({
      side: "left",
      height: 0.4,
    });
    expect(readMicrophoneChipPlace({ side: "right", height: 3 })).toEqual({
      side: "right",
      height: 1,
    });
    expect(readMicrophoneChipPlace({ side: "top", height: 0.4 })).toBeUndefined();
    expect(readMicrophoneChipPlace({ side: "left", height: Number.NaN })).toBeUndefined();
    expect(readMicrophoneChipPlace("left")).toBeUndefined();
    expect(readMicrophoneChipPlace(undefined)).toBeUndefined();
  });
});
