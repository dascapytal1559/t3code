import {
  reduceVoiceMode,
  voiceModeGestures,
  type VoiceModeGesture,
  type VoiceModeState,
} from "./voiceModeMachine";

/**
 * For a control that reports each press on its own and leaves the counting to the app, such as
 * the Action button. A run of presses means what the press map said that many presses mean when
 * the run began, however the state moves while it is counted; this decides only when a run can
 * act before its window closes, from the press map itself.
 */

const GESTURES = [
  "press",
  "doublePress",
  "triplePress",
] as const satisfies ReadonlyArray<VoiceModeGesture>;

/** The gesture a run of `count` presses makes. */
export function gestureOfPresses(count: number): VoiceModeGesture {
  return GESTURES[Math.min(Math.max(count, 1), GESTURES.length) - 1] ?? "press";
}

/** The most presses in a row that mean anything right now; a run that reaches it acts at once. */
export function pressLimit(state: VoiceModeState): number {
  const gestures = voiceModeGestures(state);
  if (gestures.triplePress !== null) return 3;
  return gestures.doublePress !== null ? 2 : 1;
}

/**
 * Whether the first press of a run can act as it comes rather than when the window closes: it does
 * something, and every longer run that means anything ends where it would have without it. Keeping
 * a recording is such a press, since two presses (send) and three (throw away) both start by
 * closing the microphone.
 */
export function firstPressActsAtOnce(state: VoiceModeState): boolean {
  const gestures = voiceModeGestures(state);
  if (gestures.press === null) return false;
  const pressed = reduceVoiceMode(state, { type: "press" }).state;
  return GESTURES.slice(1, pressLimit(state)).every((gesture) =>
    sameValue(
      reduceVoiceMode(pressed, { type: "pressRun", gesture, action: gestures[gesture] }).state,
      reduceVoiceMode(state, { type: gesture }).state,
    ),
  );
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  const leftEntries = Object.entries(left);
  const rightEntries = new Map(Object.entries(right));
  return (
    leftEntries.length === rightEntries.size &&
    leftEntries.every(
      ([key, value]) => rightEntries.has(key) && sameValue(value, rightEntries.get(key)),
    )
  );
}
