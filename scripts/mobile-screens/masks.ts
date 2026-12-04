/**
 * Where a picture pair may differ only because time passed between the two runs: an element
 * whose text, frame aside, differs only in a time ("170ms", "12m", "3:41 PM", "in 2 days").
 */
import type { RawSnapshotData, RawSnapshotNode } from "../mobile-audit/diff.ts";
import type { Box } from "./pixels.ts";

const TIME =
  /\d+(?:[.,]\d+)?\s?(?:ms|s|m|h|d|w|secs?|mins?|hrs?|seconds?|minutes?|hours?|days?|weeks?)\b|\d{1,2}:\d{2}(?:\s?[AP]M)?/gi;

/** The text with every time replaced, so "Testing · 12m" and "Testing · 19m" compare equal. */
export const withoutTimes = (text: string) => text.replace(TIME, "#t");

const textOf = (node: RawSnapshotNode) => [node.label, node.value].filter(Boolean).join("\n");

const sameFrame = (a: RawSnapshotNode, b: RawSnapshotNode) =>
  a.rect !== undefined &&
  b.rect !== undefined &&
  Math.abs(a.rect.x - b.rect.x) <= 2 &&
  Math.abs(a.rect.y - b.rect.y) <= 2 &&
  Math.abs(a.rect.width - b.rect.width) <= 2 &&
  Math.abs(a.rect.height - b.rect.height) <= 2;

/** Rects, in picture pixels, of elements whose text changed only in its times. */
export function timeMasks(
  before: RawSnapshotData,
  after: RawSnapshotData,
  pixelDensity: number,
): ReadonlyArray<Box> {
  const masks: Box[] = [];
  for (const node of after.nodes) {
    const text = textOf(node);
    if (!node.rect || text.search(TIME) === -1) continue;
    const plain = withoutTimes(text);
    const match = before.nodes.find(
      (candidate) =>
        sameFrame(candidate, node) &&
        textOf(candidate) !== text &&
        withoutTimes(textOf(candidate)) === plain,
    );
    if (!match) continue;
    masks.push({
      x: Math.round(node.rect.x * pixelDensity),
      y: Math.round(node.rect.y * pixelDensity),
      width: Math.round(node.rect.width * pixelDensity),
      height: Math.round(node.rect.height * pixelDensity),
    });
  }
  return masks;
}
