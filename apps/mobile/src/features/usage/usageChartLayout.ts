import { stackOrder, type ChartBand, type DayColumn } from "@t3tools/client-runtime/usage-chart";

/** Air above the tallest bar, so the top tick's label is not cut. */
const PLOT_TOP = 8;
const MAX_BAR_WIDTH = 64;
/** Under this many device pixels a step, gaps between bars only add antialiasing seams. */
const GAPLESS_STEP_PX = 4;

export interface BarSlot {
  readonly left: number;
  readonly width: number;
}

/**
 * Each period's bar across the plot, in points that land on whole device pixels: one width for
 * every bar, so a row of them reads even. A year of days drops the gaps and fills its steps.
 */
export function barSlots(count: number, plotWidth: number, pixelRatio: number): readonly BarSlot[] {
  if (count <= 0 || plotWidth <= 0) return [];
  const stepPx = (plotWidth * pixelRatio) / count;
  if (stepPx < GAPLESS_STEP_PX) {
    return Array.from({ length: count }, (_, index) => {
      const left = Math.round(index * stepPx);
      return {
        left: left / pixelRatio,
        width: (Math.round((index + 1) * stepPx) - left) / pixelRatio,
      };
    });
  }
  const gapPx = Math.max(1, stepPx * 0.2);
  const widthPx = Math.max(1, Math.round(Math.min(stepPx - gapPx, MAX_BAR_WIDTH * pixelRatio)));
  return Array.from({ length: count }, (_, index) => ({
    left: Math.round(index * stepPx + (stepPx - widthPx) / 2) / pixelRatio,
    width: widthPx / pixelRatio,
  }));
}

/** A value's place down the plot; in a mirror chart, above or below the centre line. */
export function valueToY(value: number, max: number, height: number, mirror?: "up" | "down") {
  if (mirror !== undefined) {
    const half = (height - PLOT_TOP) / 2;
    const offset = max === 0 ? 0 : (value / max) * half;
    return mirror === "up" ? PLOT_TOP + half - offset : PLOT_TOP + half + offset;
  }
  return max === 0 ? height : height - (value / max) * (height - PLOT_TOP);
}

/** Where the bars start: the plot's foot, or a mirror chart's centre line. */
export function zeroLineY(height: number, mirrored: boolean) {
  return valueToY(0, 1, height, mirrored ? "up" : undefined);
}

export interface TickRow {
  readonly key: string;
  readonly tick: number;
  readonly y: number;
}

/** The gridlines: a mirror chart draws each tick above and below its centre line. */
export function tickRows(
  scale: { readonly ticks: readonly number[]; readonly max: number; readonly mirrored: boolean },
  height: number,
): readonly TickRow[] {
  if (!scale.mirrored) {
    return scale.ticks.map((tick) => ({
      key: String(tick),
      tick,
      y: valueToY(tick, scale.max, height),
    }));
  }
  return scale.ticks.flatMap((tick) =>
    tick === 0
      ? [{ key: "0", tick, y: valueToY(0, scale.max, height, "up") }]
      : [
          { key: `up-${tick}`, tick, y: valueToY(tick, scale.max, height, "up") },
          { key: `down-${tick}`, tick, y: valueToY(tick, scale.max, height, "down") },
        ],
  );
}

const number = (value: number) => String(Math.round(value * 1000) / 1000);

/**
 * The bars as one SVG path per band, in the series' order: a year of days is then a handful of
 * shapes instead of thousands of views. Bands stack largest on top (outermost in a mirror chart),
 * meet on whole device pixels with no seam, and a period with any usage keeps at least one pixel.
 */
export function bandPaths({
  columns,
  series,
  max,
  slots,
  height,
  pixelRatio,
}: {
  readonly columns: readonly DayColumn[];
  readonly series: readonly ChartBand[];
  readonly max: number;
  readonly slots: readonly BarSlot[];
  readonly height: number;
  readonly pixelRatio: number;
}): readonly string[] {
  const paths = series.map(() => "");
  if (max <= 0) return paths;
  const snap = (y: number) => Math.round(y * pixelRatio) / pixelRatio;
  const order = stackOrder(columns, series.length);
  const mirrored = series.some((entry) => entry.below === true);
  const upper = order.filter((slot) => series[slot]?.below !== true);
  const lower = order.filter((slot) => series[slot]?.below === true);
  const pixel = 1 / pixelRatio;

  columns.forEach((column, index) => {
    const slot = slots[index];
    if (slot === undefined) return;
    const rect = (band: number, from: number, to: number) => {
      const top = Math.min(from, to);
      const size = Math.abs(to - from);
      if (size <= 0) return false;
      paths[band] +=
        `M${number(slot.left)} ${number(top)}h${number(slot.width)}v${number(size)}h${number(-slot.width)}Z`;
      return true;
    };
    // Each side grows away from the zero line, its smallest band first, so the largest ends outermost.
    const side = (bands: readonly number[], mirror: "up" | "down" | undefined) => {
      const zero = snap(valueToY(0, max, height, mirror));
      let reached = 0;
      let edge = zero;
      let drawn = false;
      let largest: number | null = null;
      for (let at = bands.length - 1; at >= 0; at -= 1) {
        const band = bands[at]!;
        const value = column.bands[band]?.value ?? 0;
        if (value <= 0) continue;
        if (largest === null || value > (column.bands[largest]?.value ?? 0)) largest = band;
        reached += value;
        const next = snap(valueToY(reached, max, height, mirror));
        if (rect(band, edge, next)) drawn = true;
        edge = next;
      }
      if (!drawn && largest !== null)
        rect(largest, zero, mirror === "down" ? zero + pixel : zero - pixel);
    };
    if (mirrored) {
      side(upper, "up");
      side(lower, "down");
    } else {
      side(order, undefined);
    }
  });
  return paths;
}

/** The period under a touch at `x` in a plot `plotWidth` wide. */
export function periodIndexAt(x: number, plotWidth: number, count: number): number | null {
  if (count <= 0 || plotWidth <= 0) return null;
  return Math.min(count - 1, Math.max(0, Math.floor((x / plotWidth) * count)));
}

/** The readout beside its period: to the right where it fits, else to the left, kept in the plot. */
export function readoutLeft({
  index,
  count,
  plotWidth,
  width,
  gap = 8,
}: {
  readonly index: number;
  readonly count: number;
  readonly plotWidth: number;
  readonly width: number;
  readonly gap?: number;
}): number {
  const step = plotWidth / Math.max(1, count);
  const right = (index + 1) * step + gap;
  const preferred = right + width <= plotWidth ? right : index * step - gap - width;
  return Math.min(Math.max(0, preferred), Math.max(0, plotWidth - width));
}
