import { describe, expect, it } from "vite-plus/test";

import {
  axisLabelIndices,
  buildPeriodColumns,
  chartScale,
  stackOrder,
  stackedPeak,
} from "./usageChart.ts";

describe("buildPeriodColumns", () => {
  const days = ["2026-08-01", "2026-08-02", "2026-08-03"];
  const values = new Map([
    [
      "2026-08-01",
      new Map([
        ["codex", 10],
        ["claude", 20],
        ["pi", 5],
        ["muse", 7],
      ]),
    ],
    ["2026-08-03", new Map([["claude", 5]])],
  ]);
  const valueAt = (period: string, key: string) => values.get(period)?.get(key) ?? 0;
  const series = (keys: readonly string[]) => keys.map((key) => ({ key }));

  it("keeps band values absolute rather than cumulative", () => {
    const [first] = buildPeriodColumns(days, series(["codex", "claude", "grok", "pi"]), valueAt);

    expect(first?.bands).toEqual([
      { key: "codex", value: 10 },
      { key: "claude", value: 20 },
      { key: "grok", value: 0 },
      { key: "pi", value: 5 },
    ]);
  });

  it("scales to the tallest stacked bar of the shown series", () => {
    const shown = (keys: readonly string[]) =>
      stackedPeak(buildPeriodColumns(days, series(keys), valueAt));

    expect(shown(["codex", "claude", "pi", "muse"])).toBe(42);
    expect(shown(["claude"])).toBe(20);
  });

  it("scales a mirror chart to the larger side, not the stacked total", () => {
    const mirror = [{ key: "codex" }, { key: "claude", below: true }];
    // Day one stacks to 30, but its sides are 10 above and 20 below.
    expect(chartScale(buildPeriodColumns(days, mirror, valueAt), mirror, 1)).toEqual({
      max: 20,
      ticks: [0, 10, 20],
      labeled: true,
      mirrored: true,
    });
  });

  it("stacks the series largest over the window on top, whatever the legend's order", () => {
    const columns = buildPeriodColumns(days, series(["codex", "claude", "grok", "pi"]), valueAt);

    // claude 25, codex 10, pi 5, grok 0; a tie keeps the legend's order.
    expect(stackOrder(columns, 4)).toEqual([1, 0, 3, 2]);
  });
});

describe("axisLabelIndices", () => {
  it("labels at most five buckets and always the latest", () => {
    expect(axisLabelIndices(365)).toEqual([0, 91, 182, 273, 364]);
    expect(axisLabelIndices(30)).toEqual([5, 13, 21, 29]);
    expect(axisLabelIndices(7)).toEqual([0, 2, 4, 6]);
    expect(axisLabelIndices(1)).toEqual([0]);
    expect(axisLabelIndices(0)).toEqual([]);
  });
});

describe("chartScale ticks", () => {
  const claude = [{ key: "claude" }];
  const columnsOf = (value: number) => buildPeriodColumns(["2026-08-01"], claude, () => value);

  it("keeps token ticks on whole counts for low-volume periods", () => {
    expect(chartScale(columnsOf(2), claude, 1).ticks).toEqual([0, 1, 2]);
    expect(chartScale(columnsOf(2), claude, 0.01).ticks).toEqual([0, 0.5, 1, 1.5, 2]);
  });

  it("keeps cost ticks on whole cents so labels stay distinct", () => {
    expect(chartScale(columnsOf(0.01), claude, 0.01).ticks).toEqual([0, 0.01]);
  });
});
