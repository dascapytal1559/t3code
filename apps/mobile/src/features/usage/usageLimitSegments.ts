/** A segment this wide labels itself with its account's chip and percent; narrower, the percent. */
const CHIP_WIDTH = 72;
const PERCENT_WIDTH = 36;

/** What a limit bar's account segment writes on itself. */
export type SegmentLabel = "none" | "chip" | "percent" | "index";

export function limitSegmentLabel({
  width,
  columns,
  scoped,
  wide,
}: {
  /** One segment's width: the bar's width shared by its columns. */
  readonly width: number;
  readonly columns: number;
  /** A model's share of the weekly, whose quieter row has no room for a chip. */
  readonly scoped: boolean;
  readonly wide: boolean;
}): SegmentLabel {
  // One account's segment would repeat the figure beside it, so a phone leaves it bare.
  if (!wide && columns === 1) return "none";
  if (!scoped && width >= CHIP_WIDTH) return "chip";
  return width >= PERCENT_WIDTH ? "percent" : "index";
}
