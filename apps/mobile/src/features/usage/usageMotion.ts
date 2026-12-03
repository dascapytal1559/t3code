// The desktop Usage page's motion, for a phone: its curves and timings on Reanimated. Every
// animation is one-shot, and nothing runs at rest or with Reduce Motion on.

import { Easing, FadeIn, FadeOut, LinearTransition, withTiming } from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";

/** The card opening, and the boxes around it gliding to their new places. */
const CARD_REVEAL = { duration: 420, easing: Easing.bezier(0.05, 0.35, 0.37, 1.1) };
/** The chart's bars at a card switch: the new bars pour in, then the old ones fade, on one curve. */
const BAR_SWITCH = { pour: 200, fade: 90 };
/** The chart's bars when a parent opens or closes: a cross-fade. */
const BAR_SPLIT = { enter: 320, exit: 160 };

/** New bars growing from the zero line: the plot's foot, or a mirror chart's centre. */
const pourIn = () => {
  "worklet";
  return {
    initialValues: { transform: [{ scaleY: 0 }] },
    animations: {
      transform: [{ scaleY: withTiming(1, { duration: BAR_SWITCH.pour, easing: Easing.linear }) }],
    },
  };
};

export type BarsChange = "switch" | "split";

/** What the page's one-shot motion plays, or nothing with Reduce Motion on. */
export function useUsageMotion() {
  const reduced = useReduceMotionEnabled();
  return {
    duration: (ms: number) => (reduced ? 0 : ms),
    /** A row arriving when its parent opens, each a moment after the one above. */
    rowEnter: (index: number) => (reduced ? undefined : FadeIn.duration(220).delay(40 * index)),
    /** The boxes moving to their places as a card opens and another folds. */
    boxLayout: reduced
      ? undefined
      : LinearTransition.duration(CARD_REVEAL.duration).easing(CARD_REVEAL.easing),
    cardEnter: reduced ? undefined : FadeIn.duration(CARD_REVEAL.duration),
    barsEnter: (change: BarsChange) =>
      reduced ? undefined : change === "switch" ? pourIn : FadeIn.duration(BAR_SPLIT.enter),
    barsExit: (change: BarsChange) =>
      reduced
        ? undefined
        : change === "switch"
          ? FadeOut.delay(BAR_SWITCH.pour).duration(BAR_SWITCH.fade)
          : FadeOut.duration(BAR_SPLIT.exit),
  };
}

/** Figures fade while their numbers are still arriving; the delay keeps a quick refresh from flashing. */
export function useFigureDim(dimmed: boolean) {
  const reduced = useReduceMotionEnabled();
  return {
    opacity: dimmed ? 0.4 : 1,
    transitionProperty: "opacity",
    transitionDuration: reduced ? 0 : 150,
    transitionDelay: dimmed ? 150 : 0,
  } as const;
}
