/**
 * Changed pixels between two screenshots of one state, grouped into boxes for the review page.
 * Pixels inside a mask never count: text that tells the time, and anything that moved between
 * two shots of the same state (spinners, a streaming timer). Nor does an element that landed a
 * pixel away, as a system menu's spring does from run to run, or a speck of a few pixels.
 */
import { PNG } from "pngjs";

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PixelDiff {
  readonly width: number;
  readonly height: number;
  readonly changedPixels: number;
  /** Changed regions in pixels of the after picture. */
  readonly boxes: ReadonlyArray<Box>;
  /** The two pictures differ in size: every pixel counts as changed. */
  readonly sizeChanged: boolean;
}

// pixelmatch's default: a YIQ distance above 10% of the largest possible one is a change.
const MAX_YIQ_DELTA = 35215;
const THRESHOLD = 0.1;
const CELL = 6;
// Changed cells this many cells apart join one box, so a moved label is one box, not ten.
const JOIN = 3;
// Fewer changed pixels than this in one box, about a square point at 3x, is rendering noise: a
// liquid-glass rim samples what is behind it and differs by a few pixels from run to run.
const SPECK = 10;

const decode = (png: Buffer) => PNG.sync.read(png);

function yiqDistance(a: Buffer, aIndex: number, b: Buffer, bIndex: number) {
  const blend = (value: number, alpha: number) => 255 + ((value - 255) * alpha) / 255;
  const r1 = blend(a[aIndex]!, a[aIndex + 3]!);
  const g1 = blend(a[aIndex + 1]!, a[aIndex + 3]!);
  const b1 = blend(a[aIndex + 2]!, a[aIndex + 3]!);
  const r2 = blend(b[bIndex]!, b[bIndex + 3]!);
  const g2 = blend(b[bIndex + 1]!, b[bIndex + 3]!);
  const b2 = blend(b[bIndex + 2]!, b[bIndex + 3]!);
  const y = (r1 - r2) * 0.29889531 + (g1 - g2) * 0.58662247 + (b1 - b2) * 0.11448223;
  const i = (r1 - r2) * 0.59597799 - (g1 - g2) * 0.2741761 - (b1 - b2) * 0.32180189;
  const q = (r1 - r2) * 0.21147017 - (g1 - g2) * 0.52261711 + (b1 - b2) * 0.31114694;
  return 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;
}

/** Whether `picture` has the colour `other` shows at (x, y) within a pixel of it. */
function nearby(
  other: Buffer,
  picture: Buffer,
  x: number,
  y: number,
  width: number,
  height: number,
  limit: number,
) {
  const target = (y * width + x) * 4;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (yiqDistance(other, target, picture, (ny * width + nx) * 4) <= limit) return true;
    }
  }
  return false;
}

const inside = (x: number, y: number, box: Box) =>
  x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

/**
 * Groups changed cells (each holding its count of changed pixels) into boxes: cells within JOIN
 * cells of each other share a box. Boxes with fewer than `floor` changed pixels are left out.
 */
function boxesOf(
  cells: Uint32Array,
  columns: number,
  rows: number,
  width: number,
  height: number,
  floor: number,
) {
  const seen = new Uint8Array(cells.length);
  const boxes: Box[] = [];
  let changedPixels = 0;
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || seen[start]) continue;
    let [minX, minY, maxX, maxY] = [columns, rows, -1, -1];
    let pixels = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const cell = stack.pop()!;
      pixels += cells[cell]!;
      const cx = cell % columns;
      const cy = Math.floor(cell / columns);
      minX = Math.min(minX, cx);
      minY = Math.min(minY, cy);
      maxX = Math.max(maxX, cx);
      maxY = Math.max(maxY, cy);
      for (let dy = -JOIN; dy <= JOIN; dy++) {
        for (let dx = -JOIN; dx <= JOIN; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= columns || ny >= rows) continue;
          const next = ny * columns + nx;
          if (cells[next] && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    if (pixels < floor) continue;
    changedPixels += pixels;
    const x = minX * CELL;
    const y = minY * CELL;
    boxes.push({
      x,
      y,
      width: Math.min(width, (maxX + 1) * CELL) - x,
      height: Math.min(height, (maxY + 1) * CELL) - y,
    });
  }
  return { boxes, changedPixels };
}

export function diffPngs(input: {
  readonly before: Buffer;
  readonly after: Buffer;
  readonly masks?: ReadonlyArray<Box>;
  /** The fewest changed pixels a box needs to count; 1 keeps every change. */
  readonly floor?: number;
}): PixelDiff {
  const before = decode(input.before);
  const after = decode(input.after);
  if (before.width !== after.width || before.height !== after.height) {
    return {
      width: after.width,
      height: after.height,
      changedPixels: after.width * after.height,
      boxes: [{ x: 0, y: 0, width: after.width, height: after.height }],
      sizeChanged: true,
    };
  }
  const { width, height } = after;
  const masks = input.masks ?? [];
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const cells = new Uint32Array(columns * rows);
  const limit = MAX_YIQ_DELTA * THRESHOLD * THRESHOLD;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      if (yiqDistance(before.data, index, after.data, index) <= limit) continue;
      if (masks.some((mask) => inside(x, y, mask))) continue;
      if (
        nearby(before.data, after.data, x, y, width, height, limit) &&
        nearby(after.data, before.data, x, y, width, height, limit)
      ) {
        continue;
      }
      cells[Math.floor(y / CELL) * columns + Math.floor(x / CELL)]!++;
    }
  }
  return {
    width,
    height,
    ...boxesOf(cells, columns, rows, width, height, input.floor ?? SPECK),
    sizeChanged: false,
  };
}

/** Regions that differ between two shots of the same state, padded, to mask as moving. */
export function movingRegions(first: Buffer, second: Buffer, pad = CELL * 2): ReadonlyArray<Box> {
  const diff = diffPngs({ before: first, after: second, floor: 1 });
  if (diff.sizeChanged) return [];
  return diff.boxes.map((box) => ({
    x: Math.max(0, box.x - pad),
    y: Math.max(0, box.y - pad),
    width: Math.min(diff.width, box.x + box.width + pad) - Math.max(0, box.x - pad),
    height: Math.min(diff.height, box.y + box.height + pad) - Math.max(0, box.y - pad),
  }));
}
