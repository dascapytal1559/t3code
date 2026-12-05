/** The desktop's Limits columns: as many 384 pt columns as fit, 12 pt apart. */
export const LIMITS_COLUMN_WIDTH = 384;
export const LIMITS_GAP = 12;

export function limitsColumnCount(width: number): number {
  return Math.max(1, Math.floor((width + LIMITS_GAP) / (LIMITS_COLUMN_WIDTH + LIMITS_GAP)));
}

/**
 * Fork: cards in page order, down each column and then across, as CSS columns balance them on the
 * desktop: each column ends where the shortest tallest column allows, so a short card leaves no gap
 * beside a tall one. Returns each column's card indices; trailing columns may be empty.
 */
export function packLimitsColumns(heights: readonly number[], count: number): number[][] {
  const fill = (limit: number) => {
    const columns: number[][] = [[]];
    let used = 0;
    heights.forEach((height, index) => {
      const column = columns.at(-1)!;
      const next = column.length === 0 ? height : used + LIMITS_GAP + height;
      if (column.length > 0 && next > limit) {
        columns.push([index]);
        used = height;
      } else {
        column.push(index);
        used = next;
      }
    });
    return columns;
  };
  // The tallest column always holds a run of consecutive cards, so its height is one of theirs.
  const limits = heights
    .flatMap((_, start) =>
      heights.slice(start).map((_, length) => {
        const run = heights.slice(start, start + length + 1);
        return run.reduce((sum, height) => sum + height, 0) + LIMITS_GAP * (run.length - 1);
      }),
    )
    .sort((left, right) => left - right);
  const limit = limits.find((candidate) => fill(candidate).length <= count);
  const columns = limit === undefined ? [] : fill(limit);
  return Array.from({ length: count }, (_, index) => columns[index] ?? []);
}
