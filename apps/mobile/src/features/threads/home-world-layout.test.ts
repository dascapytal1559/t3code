import { describe, expect, it } from "vite-plus/test";

import {
  CHART_KEY_HEIGHT,
  CHART_LIGHTHOUSE_HEIGHT,
  CHART_TITLE_HEIGHT,
  chartBerthCount,
  chartFlagshipMetrics,
  layoutSeaChart,
  resolveChartGrid,
  resolveDeckGrid,
  worldGridRows,
  worldSeat,
} from "./home-world-layout";

describe("command deck grid", () => {
  it("keeps three to a row up to nine, then shrinks the boxes as the crew grows", () => {
    expect(resolveDeckGrid(9)).toMatchObject({ columns: 3, size: 52 });
    expect(resolveDeckGrid(10)).toMatchObject({ columns: 4, size: 46 });
    expect(resolveDeckGrid(17)).toMatchObject({ columns: 5, size: 40 });
    expect(resolveDeckGrid(40)).toMatchObject({ columns: 6, size: 34 });
  });

  it("never lets two boxes touch, whatever the crew", () => {
    for (const count of [1, 9, 16, 25, 60]) {
      const grid = resolveDeckGrid(count);
      expect(grid.pitch).toBeGreaterThan(grid.size);
      // The widest row fits a 320-point phone inside the deck's side padding.
      expect((grid.columns - 1) * grid.pitch + grid.size).toBeLessThanOrEqual(320 - 40);
    }
  });

  it("seats workers left to right and top to bottom, centred on the core", () => {
    const grid = resolveDeckGrid(9);
    expect(worldSeat(grid, 0)).toEqual({ x: -76, y: 0 });
    expect(worldSeat(grid, 1)).toEqual({ x: 0, y: 0 });
    expect(worldSeat(grid, 5)).toEqual({ x: 76, y: 76 });
    expect(worldGridRows(grid, 7)).toBe(3);
    expect(worldGridRows(grid, 0)).toBe(0);
  });
});

describe("sea chart layout", () => {
  const grid = resolveChartGrid(366);

  it("draws one empty berth while the last row has room, and no row just for it", () => {
    expect(chartBerthCount(grid, 0)).toBe(0);
    expect(chartBerthCount(grid, 9)).toBe(10);
    expect(chartBerthCount(grid, 10)).toBe(10);
  });

  it("draws the berths closer on a narrow phone without letting them touch", () => {
    expect(grid.pitch).toBe(58);
    const narrow = resolveChartGrid(296);
    expect(narrow.pitch).toBeLessThan(58);
    expect(narrow.pitch).toBeGreaterThan(narrow.size);
    expect(4 * narrow.pitch + narrow.size).toBeLessThanOrEqual(296 - 24);
  });

  it("grows a flagship's block with its fleet", () => {
    const none = chartFlagshipMetrics(grid, 0);
    const nine = chartFlagshipMetrics(grid, 9);
    const eleven = chartFlagshipMetrics(grid, 11);
    expect(none.rows).toBe(0);
    expect(nine.rows).toBe(2);
    expect(eleven.rows).toBe(3);
    expect(none.height).toBeLessThan(nine.height);
    expect(eleven.height - nine.height).toBe(54);
  });

  it("keeps open water under a fleet's counts, where the route to the next place turns", () => {
    for (const crew of [0, 3, 9, 14]) {
      const metrics = chartFlagshipMetrics(grid, crew);
      expect(metrics.height - metrics.keyTop - CHART_KEY_HEIGHT).toBeGreaterThanOrEqual(40);
    }
  });

  it("stacks places in pin order under the title, lighthouses on alternating sides", () => {
    const layout = layoutSeaChart({
      sheetWidth: 366,
      agents: [
        { coordinator: true, crewCount: 9 },
        { coordinator: false, crewCount: 0 },
        { coordinator: false, crewCount: 0 },
      ],
    });
    const fleet = chartFlagshipMetrics(grid, 9).height;
    expect(layout.places).toEqual([
      { kind: "flagship", top: CHART_TITLE_HEIGHT, height: fleet },
      {
        kind: "lighthouse",
        top: CHART_TITLE_HEIGHT + fleet,
        height: CHART_LIGHTHOUSE_HEIGHT,
        side: "right",
      },
      {
        kind: "lighthouse",
        top: CHART_TITLE_HEIGHT + fleet + CHART_LIGHTHOUSE_HEIGHT,
        height: CHART_LIGHTHOUSE_HEIGHT,
        side: "left",
      },
    ]);
    // The rose takes the water across from the first lighthouse, which sits on the right.
    expect(layout.rose).toEqual({ x: 100, y: CHART_TITLE_HEIGHT + fleet + 92 });
    expect(layout.height).toBeGreaterThan(CHART_TITLE_HEIGHT + fleet + 2 * CHART_LIGHTHOUSE_HEIGHT);
  });

  it("still finds water for the rose on a chart with no lighthouse, and none on an empty chart", () => {
    const flagshipOnly = layoutSeaChart({
      sheetWidth: 366,
      agents: [{ coordinator: true, crewCount: 3 }],
    });
    const fleet = chartFlagshipMetrics(grid, 3).height;
    expect(flagshipOnly.rose?.y).toBeGreaterThan(CHART_TITLE_HEIGHT + fleet);
    expect(flagshipOnly.height).toBeGreaterThan(flagshipOnly.rose?.y ?? 0);
    expect(layoutSeaChart({ sheetWidth: 366, agents: [] }).rose).toBeNull();
  });
});
