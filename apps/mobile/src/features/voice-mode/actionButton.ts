import { voiceModeStatus, type VoiceModeEvent, type VoiceModeState } from "./voiceModeMachine";

/** What a press leads to, in order; "nothing" is the quiet note for a press with nothing to act on. */
export type ActionButtonStep = ReadonlyArray<VoiceModeEvent | "nothing">;

/**
 * What one, two and three presses of the Action button do, read from voice mode at the first
 * press. A press acts as it comes where more presses only build on it; only a run whose meaning a
 * further press would change waits for the window to close.
 */
export interface ActionButtonPlan {
  /** Done as the first press comes. */
  readonly now: ActionButtonStep;
  /** One press, once the window closes. */
  readonly one: ActionButtonStep;
  /** Two presses: at once when a third would mean nothing, else once the window closes. */
  readonly two: ActionButtonStep;
  /** Three presses, at once. */
  readonly three: ActionButtonStep;
}

const nothing: ActionButtonStep = ["nothing"];
const reply: ActionButtonStep = [{ type: "reply" }];
const discard: ActionButtonStep = [{ type: "discard" }];

export function actionButtonPlan(state: VoiceModeState): ActionButtonPlan {
  switch (voiceModeStatus(state)) {
    case "reading":
      // The first press's pause is undone by the skip, so reading goes on with the next message.
      return {
        now: [{ type: "pause" }],
        one: [],
        two: reply,
        three: [{ type: "skip" }, { type: "resume" }],
      };
    case "paused":
      return { now: [], one: [{ type: "resume" }], two: reply, three: [{ type: "skip" }] };
    case "waiting":
      return { now: [], one: nothing, two: reply, three: [] };
    case "listening":
      // One press keeps the recording in the reply box, as a press of the stem does.
      return { now: [{ type: "press" }], one: [], two: [{ type: "send" }], three: discard };
    case "transcribing":
    case "ready":
      return { now: [], one: nothing, two: reply, three: discard };
    case "opening":
    case "sending":
      return { now: nothing, one: [], two: [], three: [] };
  }
}

/** The most presses in a row that mean anything from this plan; a run ends at once on reaching it. */
export function actionButtonLimit(plan: ActionButtonPlan): number {
  if (plan.three.length > 0) return 3;
  return plan.two.length > 0 || plan.one.length > 0 ? 2 : 1;
}

/** What the `count`th press of a run does as it comes. */
export function actionButtonPressed(plan: ActionButtonPlan, count: number): ActionButtonStep {
  if (count === 1) return plan.now;
  if (count === 2) return actionButtonLimit(plan) === 2 ? plan.two : [];
  return plan.three;
}

/** What a run does when its window closes after `count` presses. */
export function actionButtonSettled(plan: ActionButtonPlan, count: number): ActionButtonStep {
  return count === 1 ? plan.one : plan.two;
}
