import { describe, expect, it } from "vite-plus/test";

import { barGeometry } from "./UsageProviderChart";

describe("barGeometry", () => {
  it("narrows gaps as bars multiply and drops them at a year of days", () => {
    const week = barGeometry(7);
    expect(week.width).toBe(64);
    expect(week.inset * 2 + week.width).toBeCloseTo(week.step);

    const month = barGeometry(30);
    expect(month.width).toBeLessThan(month.step);

    const year = barGeometry(365);
    expect(year.width).toBe(year.step);
  });
});
