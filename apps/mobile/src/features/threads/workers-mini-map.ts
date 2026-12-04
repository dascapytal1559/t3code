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

/** Past this many workers the bar shows a count per colour instead of a dot each. */
export const WORKERS_MINI_MAP_MAX_DOTS = 8;

const STATE_ORDER: ReadonlyArray<ThreadListV2CrewState> = ["working", "forYou", "waiting"];

export type WorkersMiniMapForm =
  | { readonly kind: "dots"; readonly dots: ReadonlyArray<ThreadListV2CrewState> }
  | {
      readonly kind: "counts";
      readonly counts: ReadonlyArray<{
        readonly state: ThreadListV2CrewState;
        readonly count: number;
      }>;
    };

/** One dot per worker while they fit, working first; past that, each colour's count. */
export function workersMiniMapForm(
  states: ReadonlyArray<ThreadListV2CrewState>,
): WorkersMiniMapForm {
  const sorted = [...states].sort(
    (left, right) => STATE_ORDER.indexOf(left) - STATE_ORDER.indexOf(right),
  );
  if (sorted.length <= WORKERS_MINI_MAP_MAX_DOTS) return { kind: "dots", dots: sorted };
  const counts = countThreadListV2CrewStates(sorted);
  return {
    kind: "counts",
    counts: STATE_ORDER.filter((state) => counts[state] > 0).map((state) => ({
      state,
      count: counts[state],
    })),
  };
}
