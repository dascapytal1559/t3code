/**
 * Fork: where a world home puts things. Both worlds seat an agent's workers in a grid, in the
 * order the agent started them, so a worker keeps its seat while the others change around it.
 */

export interface WorldGrid {
  readonly columns: number;
  /** The side of one box. */
  readonly size: number;
  /** The distance between the centres of two neighbouring boxes. */
  readonly pitch: number;
}

/** The command deck's unit grid: three to a row, then smaller boxes as the crew grows. */
export function resolveDeckGrid(count: number): WorldGrid {
  if (count <= 9) return { columns: 3, size: 52, pitch: 76 };
  if (count <= 16) return { columns: 4, size: 46, pitch: 64 };
  if (count <= 25) return { columns: 5, size: 40, pitch: 54 };
  return { columns: 6, size: 34, pitch: 46 };
}

/** The sea chart's berths: five to a row, drawn closer together on a narrow phone. */
export function resolveChartGrid(sheetWidth: number): WorldGrid {
  return { columns: 5, size: 34, pitch: Math.max(40, Math.min(58, (sheetWidth - 76) / 5)) };
}

export interface WorldSeat {
  /** Offsets from the centre of the grid's first row. */
  readonly x: number;
  readonly y: number;
}

/** Seat `index` of a grid, filled left to right and top to bottom. */
export function worldSeat(grid: WorldGrid, index: number): WorldSeat {
  return {
    x: ((index % grid.columns) - (grid.columns - 1) / 2) * grid.pitch,
    y: Math.floor(index / grid.columns) * grid.pitch,
  };
}

export function worldGridRows(grid: WorldGrid, count: number): number {
  return Math.ceil(count / grid.columns);
}

/**
 * How many berths a fleet of `count` shows: one more than it has, dashed and empty, while its
 * last row has room, which says the fleet can grow. A full row adds no row for it.
 */
export function chartBerthCount(grid: WorldGrid, count: number): number {
  return count > 0 && count % grid.columns !== 0 ? count + 1 : count;
}

export type ChartPlace =
  | { readonly kind: "flagship"; readonly top: number; readonly height: number }
  | {
      readonly kind: "lighthouse";
      readonly top: number;
      readonly height: number;
      readonly side: "left" | "right";
    };

export const CHART_TITLE_HEIGHT = 112;
export const CHART_LIGHTHOUSE_HEIGHT = 176;
const CHART_ROSE_FOOTER_HEIGHT = 124;
const CHART_BOTTOM_PADDING = 18;
/** Rows of berths sit closer than columns, as on the concept. */
export const CHART_ROW_PITCH = 54;
/** How far a lighthouse or the rose sits in from its edge of the sheet. */
export const CHART_SIDE_INSET = 100;
/** The line of counts under a fleet, and the open water kept below it for a route to turn in. */
export const CHART_KEY_HEIGHT = 22;
const CHART_KEY_CLEARANCE = 46;

/** The flagship block's own measures, from its top: ship, name banner, rig, berths, key. */
export function chartFlagshipMetrics(grid: WorldGrid, crewCount: number) {
  const shipY = 84;
  const bannerTop = shipY + 48;
  const bannerBottom = bannerTop + 22;
  const barY = bannerBottom + 16;
  const firstRowY = barY + 28;
  const rows = worldGridRows(grid, chartBerthCount(grid, crewCount));
  const keyTop =
    rows === 0 ? bannerBottom + 24 : firstRowY + (rows - 1) * CHART_ROW_PITCH + grid.size / 2 + 33;
  return {
    shipY,
    bannerTop,
    bannerBottom,
    barY,
    firstRowY,
    rows,
    keyTop,
    height: keyTop + CHART_KEY_HEIGHT + CHART_KEY_CLEARANCE,
  };
}

/**
 * The chart as a column of places, in pin order: a coordinator is a flagship over its fleet, any
 * other agent a lighthouse on its own island, alternating sides so a route can wind between them.
 */
export function layoutSeaChart(input: {
  readonly sheetWidth: number;
  readonly agents: ReadonlyArray<{ readonly coordinator: boolean; readonly crewCount: number }>;
}): {
  readonly places: ReadonlyArray<ChartPlace>;
  /** Where the compass rose goes, or null when the chart has no free water for it. */
  readonly rose: { readonly x: number; readonly y: number } | null;
  readonly height: number;
} {
  const grid = resolveChartGrid(input.sheetWidth);
  const places: ChartPlace[] = [];
  let top = CHART_TITLE_HEIGHT;
  let lighthouses = 0;
  let rose: { x: number; y: number } | null = null;
  for (const agent of input.agents) {
    if (agent.coordinator) {
      const { height } = chartFlagshipMetrics(grid, agent.crewCount);
      places.push({ kind: "flagship", top, height });
      top += height;
      continue;
    }
    const side = lighthouses % 2 === 0 ? "right" : "left";
    // The rose takes the open water across from the first lighthouse.
    if (lighthouses === 0) rose = { x: CHART_SIDE_INSET, y: top + 92 };
    lighthouses += 1;
    places.push({ kind: "lighthouse", top, height: CHART_LIGHTHOUSE_HEIGHT, side });
    top += CHART_LIGHTHOUSE_HEIGHT;
  }
  if (rose === null && places.length > 0) {
    rose = { x: CHART_SIDE_INSET, y: top + 68 };
    top += CHART_ROSE_FOOTER_HEIGHT;
  }
  return { places, rose, height: top + CHART_BOTTOM_PADDING };
}
