import { countThreadListV2CrewStates, type ThreadListV2CrewState } from "./threadListV2";

/**
 * Fork: a coordinator's workers as dots in its thread's bar: working blue, holding something for
 * the captain orange (Waiting for captain, an approval, a question, a failure), waiting gray.
 */
export const WORKERS_MINI_MAP_DOT_CLASS_NAMES: Readonly<Record<ThreadListV2CrewState, string>> = {
  working: "bg-adaptive-sky-600-400",
  forYou: "bg-adaptive-orange-600-400",
  waiting: "bg-foreground-muted",
};

/**
 * Dots one line holds: eight working dots fill the space beside the bar's name on a 375pt-wide
 * iPhone, so every line keeps to that.
 */
export const WORKERS_MINI_MAP_LINE_DOTS = 8;

const STATE_ORDER: ReadonlyArray<ThreadListV2CrewState> = ["working", "forYou", "waiting"];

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
 * One line of dots while every worker fits, working first. Past that, working on the first line
 * and the rest on the second; once either line overflows, each colour's count.
 */
export function workersMiniMapForm(
  states: ReadonlyArray<ThreadListV2CrewState>,
): WorkersMiniMapForm {
  const sorted = [...states].sort(
    (left, right) => STATE_ORDER.indexOf(left) - STATE_ORDER.indexOf(right),
  );
  if (sorted.length === 0) return { kind: "dots", lines: [] };
  if (sorted.length <= WORKERS_MINI_MAP_LINE_DOTS) return { kind: "dots", lines: [sorted] };
  const working = sorted.filter((state) => state === "working");
  const rest = sorted.filter((state) => state !== "working");
  if (working.length <= WORKERS_MINI_MAP_LINE_DOTS && rest.length <= WORKERS_MINI_MAP_LINE_DOTS) {
    return { kind: "dots", lines: [working, rest] };
  }
  const counts = countThreadListV2CrewStates(sorted);
  return {
    kind: "counts",
    counts: STATE_ORDER.filter((state) => counts[state] > 0).map((state) => ({
      state,
      count: counts[state],
    })),
  };
}
