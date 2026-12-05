import { describe, expect, it } from "vite-plus/test";

import { limitsColumnCount, packLimitsColumns } from "./usageLimitsColumns";

describe("limitsColumnCount", () => {
  it("keeps a phone to one column and fits as many 384 pt columns as a wide screen holds", () => {
    expect(limitsColumnCount(0)).toBe(1);
    expect(limitsColumnCount(398)).toBe(1);
    expect(limitsColumnCount(780)).toBe(2);
    expect(limitsColumnCount(1080)).toBe(2);
    expect(limitsColumnCount(1188)).toBe(3);
  });
});

describe("packLimitsColumns", () => {
  it("fills down each column in page order, balancing the tallest column", () => {
    expect(packLimitsColumns([100, 100, 100, 100], 2)).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it("packs short cards under each other beside a tall one rather than leaving a gap", () => {
    expect(packLimitsColumns([300, 80, 80, 80], 2)).toEqual([[0], [1, 2, 3]]);
    expect(packLimitsColumns([80, 80, 80, 300], 2)).toEqual([[0, 1, 2], [3]]);
  });

  it("leaves trailing columns empty when there are fewer cards than columns", () => {
    expect(packLimitsColumns([120], 3)).toEqual([[0], [], []]);
    expect(packLimitsColumns([], 2)).toEqual([[], []]);
  });
});
