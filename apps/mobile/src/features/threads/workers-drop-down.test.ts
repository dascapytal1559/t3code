import { describe, expect, it } from "vite-plus/test";

import { workersListHeight } from "./workers-drop-down";

// iPhone 17: 874pt tall, so the list caps at 541.88pt.
const windowHeight = 874;

describe("workers drop-down height", () => {
  it("fits four workers with two-line titles in full", () => {
    // Each card measured 91pt on the iPhone 17 simulator, plus the list's 16pt bottom padding.
    const contentHeight = 4 * 91 + 16;
    expect(workersListHeight({ rows: 4, contentHeight, windowHeight })).toBe(contentHeight);
  });

  it("shrinks to one-line cards instead of leaving a gap", () => {
    const contentHeight = 4 * 68 + 16;
    expect(workersListHeight({ rows: 4, contentHeight, windowHeight })).toBe(contentHeight);
  });

  it("stops at its cap and lets the list scroll", () => {
    expect(workersListHeight({ rows: 8, contentHeight: 8 * 91 + 16, windowHeight })).toBe(
      windowHeight * 0.62,
    );
  });

  it("estimates from the worker count until the list reports its height", () => {
    expect(workersListHeight({ rows: 3, contentHeight: null, windowHeight })).toBe(3 * 76 + 24);
    expect(workersListHeight({ rows: 3, contentHeight: 0, windowHeight })).toBe(3 * 76 + 24);
  });

  it("keeps room for two cards with one worker or none", () => {
    expect(workersListHeight({ rows: 1, contentHeight: 107, windowHeight })).toBe(152);
    expect(workersListHeight({ rows: 0, contentHeight: null, windowHeight })).toBe(152);
  });
});
