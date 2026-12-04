import { describe, expect, it } from "vite-plus/test";

import { limitSegmentLabel } from "./usageLimitSegments";

describe("limitSegmentLabel", () => {
  it("leaves a lone account's segment bare on a phone, where the figure beside it says the same", () => {
    expect(limitSegmentLabel({ width: 340, columns: 1, scoped: false, wide: false })).toBe("none");
    expect(limitSegmentLabel({ width: 600, columns: 1, scoped: false, wide: true })).toBe("chip");
  });

  it("gives each of three accounts across a phone its chip and percent", () => {
    expect(limitSegmentLabel({ width: 110, columns: 3, scoped: false, wide: false })).toBe("chip");
  });

  it("keeps a model's quieter row to percents", () => {
    expect(limitSegmentLabel({ width: 110, columns: 3, scoped: true, wide: false })).toBe(
      "percent",
    );
  });

  it("falls back to the percent, then the segment's number, as segments narrow", () => {
    expect(limitSegmentLabel({ width: 60, columns: 5, scoped: false, wide: false })).toBe(
      "percent",
    );
    expect(limitSegmentLabel({ width: 30, columns: 10, scoped: false, wide: false })).toBe("index");
  });
});
