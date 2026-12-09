import { countThreadListV2CrewStates, type ThreadListV2CrewState } from "./threadListV2";

/**
 * Fork: a coordinator's workers as dots in its thread's bar, drawn working blue, then waiting gray,
 * then holding something for the captain orange (Waiting for captain, an approval, a question, a
 * failure).
 */
export const WORKERS_MINI_MAP_DOT_CLASS_NAMES: Readonly<Record<ThreadListV2CrewState, string>> = {
  working: "bg-adaptive-sky-600-400",
  forYou: "bg-adaptive-orange-600-400",
  waiting: "bg-foreground-muted",
};

/** Dots one line holds: twelve fit beside "Firstmate" on a 375pt-wide iPhone. */
const WORKERS_MINI_MAP_LINE_DOTS = 12;

/** Dots that stay on one line; a handful split over two reads as a shape, not a crew. */
const WORKERS_MINI_MAP_ONE_LINE_DOTS = 8;

/** Workers past which each colour shows as a count. */
const WORKERS_MINI_MAP_MAX_DOTS = 16;

const STATE_ORDER: ReadonlyArray<ThreadListV2CrewState> = ["working", "waiting", "forYou"];

export type WorkersMiniMapForm =
  | {
      readonly kind: "dots";
      readonly lines: ReadonlyArray<ReadonlyArray<ThreadListV2CrewState>>;
    }
  | {
      readonly kind: "counts";
      readonly counts: ReadonlyArray<{
        readonly state: ThreadListV2CrewState;
        readonly count: number;
      }>;
    };

/**
 * Dots in colour order: one line up to eight, then two lines with the captain's orange alone on the
 * second, so the blue and gray share the first. When that does not fit twelve dots a line, or there
 * is no orange to set apart, the break falls where the wider line is narrowest, keeping each colour
 * whole when a break between colours fits. Past sixteen, each colour's count.
 */
export function workersMiniMapForm(
  states: ReadonlyArray<ThreadListV2CrewState>,
): WorkersMiniMapForm {
  const sorted = [...states].sort(
    (left, right) => STATE_ORDER.indexOf(left) - STATE_ORDER.indexOf(right),
  );
  if (sorted.length > WORKERS_MINI_MAP_MAX_DOTS) {
    const counts = countThreadListV2CrewStates(sorted);
    return {
      kind: "counts",
      counts: STATE_ORDER.filter((state) => counts[state] > 0).map((state) => ({
        state,
        count: counts[state],
      })),
    };
  }
  if (sorted.length <= WORKERS_MINI_MAP_ONE_LINE_DOTS) {
    return { kind: "dots", lines: sorted.length === 0 ? [] : [sorted] };
  }
  const forYouStart = sorted.indexOf("forYou");
  const lineBreak =
    forYouStart > 0 &&
    forYouStart <= WORKERS_MINI_MAP_LINE_DOTS &&
    sorted.length - forYouStart <= WORKERS_MINI_MAP_LINE_DOTS
      ? forYouStart
      : narrowestLineBreak(sorted);
  return { kind: "dots", lines: [sorted.slice(0, lineBreak), sorted.slice(lineBreak)] };
}

/** Where the second line starts when orange cannot take it: a break between colours first, then the narrower, then earlier. */
function narrowestLineBreak(sorted: ReadonlyArray<ThreadListV2CrewState>): number {
  const lineBreak = (at: number) => ({
    at,
    splitsColour: sorted[at - 1] === sorted[at],
    width: Math.max(at, sorted.length - at),
  });
  // Sixteen dots or fewer always fit when broken in the middle.
  let best = lineBreak(Math.floor(sorted.length / 2));
  for (let at = 1; at < sorted.length; at++) {
    const candidate = lineBreak(at);
    if (candidate.width > WORKERS_MINI_MAP_LINE_DOTS) continue;
    const order =
      Number(candidate.splitsColour) - Number(best.splitsColour) ||
      candidate.width - best.width ||
      candidate.at - best.at;
    if (order < 0) best = candidate;
  }
  return best.at;
}
