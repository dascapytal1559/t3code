/** What the chart's maths needs of one band of the stacked bars. */
export interface ChartBand {
  readonly key: string;
  /** Its figures are still arriving, so it draws faded. */
  readonly loading?: boolean;
  /** Drawn below the centre line: the chart mirrors when any band is. */
  readonly below?: boolean;
}

export interface DayColumn {
  readonly bands: readonly { readonly key: string; readonly value: number }[];
  readonly total: number;
}

const TICK_COUNT = 4;
const MAX_AXIS_LABELS = 5;

export function buildPeriodColumns(
  periods: readonly string[],
  series: readonly ChartBand[],
  valueAt: (period: string, key: string) => number,
): readonly DayColumn[] {
  return periods.map((period) => {
    const bands = series.map(({ key }) => ({ key, value: valueAt(period, key) }));
    return { bands, total: bands.reduce((sum, band) => sum + band.value, 0) };
  });
}

function niceScale(
  peak: number,
  count: number,
  minStep: number,
): { max: number; ticks: readonly number[] } {
  if (peak <= 0) return { max: 0, ticks: [0] };

  const rawStep = peak / count;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = Math.max(
    (normalized > 5 ? 10 : normalized > 2 ? 5 : normalized > 1 ? 2 : 1) * magnitude,
    minStep,
  );

  const max = Math.ceil(peak / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= max + step * 1e-6; value += step) ticks.push(value);
  return { max, ticks };
}

const PLACEHOLDER_TICKS = Array.from({ length: TICK_COUNT + 1 }, (_, index) => index);

export function stackedPeak(columns: readonly DayColumn[]) {
  return columns.reduce((max, column) => Math.max(max, column.total), 0);
}

/** A column's bands above and below the centre line of a mirror chart. */
export function sideTotals(column: DayColumn, series: readonly ChartBand[]) {
  let up = 0;
  let down = 0;
  column.bands.forEach((band, slot) => {
    if (series[slot]?.below === true) down += band.value;
    else up += band.value;
  });
  return { up, down };
}

export function chartScale(
  columns: readonly DayColumn[],
  series: readonly ChartBand[],
  minStep: number,
) {
  const mirrored = series.some((entry) => entry.below === true);
  // A mirror chart scales both halves alike, to the larger side's peak, with half the ticks each.
  const peak = mirrored
    ? columns.reduce((max, column) => {
        const { up, down } = sideTotals(column, series);
        return Math.max(max, up, down);
      }, 0)
    : stackedPeak(columns);
  const count = mirrored ? TICK_COUNT / 2 : TICK_COUNT;
  return peak === 0 && series.some((entry) => entry.loading === true)
    ? { max: count, ticks: PLACEHOLDER_TICKS.slice(0, count + 1), labeled: false, mirrored }
    : { ...niceScale(peak, count, minStep), labeled: true, mirrored };
}

/** Evenly spaced buckets to label, counted back from the latest so it is always labelled. */
export function axisLabelIndices(count: number): readonly number[] {
  if (count === 0) return [];
  const stride = Math.max(1, Math.ceil((count - 1) / (MAX_AXIS_LABELS - 1)));
  const indices: number[] = [];
  for (let index = count - 1; index >= 0; index -= stride) indices.unshift(index);
  return indices;
}

/**
 * The series' slots in stacking order, top band first: the largest over the window on top,
 * whatever order the legend lists them in. One order for every bar, so a band never hops.
 */
export function stackOrder(columns: readonly DayColumn[], count: number): readonly number[] {
  const totals = Array.from({ length: count }, (_, slot) =>
    columns.reduce((sum, column) => sum + (column.bands[slot]?.value ?? 0), 0),
  );
  return totals.map((_, slot) => slot).sort((a, b) => totals[b]! - totals[a]! || a - b);
}
