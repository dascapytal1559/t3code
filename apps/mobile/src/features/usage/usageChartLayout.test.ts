import { buildPeriodColumns } from "@t3tools/client-runtime/usage-chart";
import { describe, expect, it } from "vite-plus/test";

import {
  bandPaths,
  barSlots,
  periodIndexAt,
  readoutLeft,
  tickRows,
  valueToY,
  zeroLineY,
} from "./usageChartLayout";

/** A path's rectangles, as the device pixels they cover at 3x. */
const rects = (path: string) =>
  [...path.matchAll(/M(\S+) (\S+)h(\S+)v(\S+)h/g)].map(([, x, y, width, height]) => ({
    left: Number(x) * 3,
    top: Number(y) * 3,
    width: Number(width) * 3,
    height: Number(height) * 3,
  }));

describe("barSlots", () => {
  it("gives every bar one whole-pixel width and keeps a gap between neighbours", () => {
    const slots = barSlots(30, 330, 3);
    const widths = new Set(slots.map((slot) => Math.round(slot.width * 3)));
    expect(widths.size).toBe(1);
    for (const slot of slots) expect(slot.left * 3).toBeCloseTo(Math.round(slot.left * 3));
    slots.slice(1).forEach((slot, index) => {
      const previous = slots[index]!;
      expect(slot.left - (previous.left + previous.width)).toBeGreaterThanOrEqual(1 / 3 - 1e-9);
    });
    expect(slots.at(-1)!.left + slots.at(-1)!.width).toBeLessThanOrEqual(330);
  });

  it("drops the gaps at a year of days, so the bars fill the plot with no seam", () => {
    const slots = barSlots(365, 330, 3);
    expect(slots[0]!.left).toBe(0);
    slots.slice(1).forEach((slot, index) => {
      const previous = slots[index]!;
      expect(slot.left).toBeCloseTo(previous.left + previous.width);
    });
    expect(slots.at(-1)!.left + slots.at(-1)!.width).toBeCloseTo(330);
  });

  it("caps a bar's width when there are few periods", () => {
    expect(barSlots(2, 330, 3)[0]!.width).toBe(64);
  });
});

describe("bandPaths", () => {
  const days = ["2026-08-01", "2026-08-02"];
  const values: Record<string, Record<string, number>> = {
    "2026-08-01": { small: 10, large: 30 },
    "2026-08-02": { small: 20, large: 20 },
  };
  const valueAt = (period: string, key: string) => values[period]?.[key] ?? 0;
  const slots = barSlots(2, 200, 3);

  it("stacks the band that is largest over the window on top, with no seam between bands", () => {
    const series = [{ key: "small" }, { key: "large" }];
    const [small, large] = bandPaths({
      columns: buildPeriodColumns(days, series, valueAt),
      series,
      max: 40,
      slots,
      height: 208,
      pixelRatio: 3,
    }).map(rects);

    // Day one: 10 of 40 at the foot, 30 above it, filling the plot under its 8 pt of air.
    expect(small![0]).toMatchObject({ top: 474, height: 150 });
    expect(large![0]).toMatchObject({ top: 24, height: 450 });
    for (const day of [0, 1]) {
      expect(large![day]!.top + large![day]!.height).toBe(small![day]!.top);
    }
  });

  it("draws a mirror chart's lower bands down from the centre line", () => {
    const series = [{ key: "small", below: true }, { key: "large" }];
    const [small, large] = bandPaths({
      columns: buildPeriodColumns(days, series, valueAt),
      series,
      max: 40,
      slots,
      height: 208,
      pixelRatio: 3,
    }).map(rects);
    const centre = zeroLineY(208, true) * 3;

    expect(large![0]!.top + large![0]!.height).toBe(centre);
    expect(small![0]!.top).toBe(centre);
    // The halves share one scale: 30 above is three times 10 below.
    expect(large![0]!.height).toBe(small![0]!.height * 3);
  });

  it("keeps a period with any usage at least one pixel tall", () => {
    const series = [{ key: "small" }, { key: "large" }];
    const tiny = (period: string, key: string) =>
      period === days[0] ? (key === "large" ? 1000 : 0) : key === "small" ? 0.001 : 0;
    const [small] = bandPaths({
      columns: buildPeriodColumns(days, series, tiny),
      series,
      max: 1000,
      slots,
      height: 208,
      pixelRatio: 3,
    }).map(rects);

    expect(small).toHaveLength(1);
    expect(small![0]!.height).toBeCloseTo(1);
  });

  it("draws nothing when the scale is empty", () => {
    const series = [{ key: "small" }];
    expect(
      bandPaths({
        columns: buildPeriodColumns(days, series, () => 0),
        series,
        max: 0,
        slots,
        height: 208,
        pixelRatio: 3,
      }),
    ).toEqual([""]);
  });
});

describe("tickRows", () => {
  it("draws a mirror chart's ticks above and below its centre line", () => {
    const rows = tickRows({ ticks: [0, 10, 20], max: 20, mirrored: true }, 208);
    expect(rows.map((row) => row.key)).toEqual(["0", "up-10", "down-10", "up-20", "down-20"]);
    expect(rows[0]!.y).toBe(108);
    expect(rows[3]!.y).toBe(8);
    expect(rows[4]!.y).toBe(208);
  });

  it("runs a stacked chart's ticks from the foot up", () => {
    const rows = tickRows({ ticks: [0, 20, 40], max: 40, mirrored: false }, 208);
    expect(rows.map((row) => row.y)).toEqual([208, 108, 8]);
    expect(valueToY(40, 40, 208)).toBe(8);
  });
});

describe("touch readout", () => {
  it("finds the period under a touch, and holds to the plot's ends", () => {
    expect(periodIndexAt(0, 300, 30)).toBe(0);
    expect(periodIndexAt(155, 300, 30)).toBe(15);
    expect(periodIndexAt(300, 300, 30)).toBe(29);
    expect(periodIndexAt(-20, 300, 30)).toBe(0);
    expect(periodIndexAt(10, 0, 30)).toBeNull();
  });

  it("sits right of its period where it fits, else left, and never leaves the plot", () => {
    const at = (index: number) => readoutLeft({ index, count: 30, plotWidth: 300, width: 150 });
    expect(at(2)).toBe(38);
    expect(at(25)).toBe(92);
    // Mid-plot it fits on neither side, so it stops at the plot's edge.
    expect(at(14)).toBe(0);
  });
});
