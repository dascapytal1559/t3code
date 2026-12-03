import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type {
  VoiceModeActivityButtonProps,
  VoiceModeActivityProps,
} from "../../widgets/VoiceModeActivity";
import { VOICE_MODE_ACTION_LABEL, VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { gestureFor, type VoiceModeAction, type VoiceModeGesture } from "./voiceModeMachine";
import type { VoiceModeView } from "./voiceModeSession";

/** A lock-screen button: a gesture's action as the panel names it, or the lock screen's pause. */
export type VoiceModeActivityAction = VoiceModeAction | "pause";

/** The End button's target, written out in the layout, which cannot import it. */
export const VOICE_MODE_ACTIVITY_END = "end";

const PAUSE_LABEL = msg("Pause", { $context: "voice mode action" });
const END_LABEL = msg("End voice mode");

const SYMBOL: Record<VoiceModeActivityAction, VoiceModeActivityButtonProps["systemImage"]> = {
  reply: "mic.fill",
  keep: "checkmark",
  another: "mic.badge.plus",
  resume: "play.fill",
  skip: "forward.end.fill",
  send: "arrow.up",
  discard: "trash",
  dropLast: "arrow.uturn.backward",
  replay: "arrow.clockwise",
  pause: "pause.fill",
};

function isVoiceModeAction(value: string): value is VoiceModeAction {
  return Object.hasOwn(VOICE_MODE_ACTION_LABEL, value);
}

/**
 * The buttons, in the panel's order (three presses, one, two) so the hand finds the same place.
 * Reading, two and three presses both skip, so Pause takes the first place.
 */
export function voiceModeActivityActions(
  view: VoiceModeView,
): ReadonlyArray<VoiceModeActivityAction> {
  const { press, doublePress, triplePress } = view.gestures;
  const first =
    view.status === "reading" ? "pause" : triplePress === doublePress ? null : triplePress;
  return [first, press, doublePress].filter(
    (action): action is VoiceModeActivityAction => action !== null,
  );
}

export function voiceModeActivityProps(
  input: {
    readonly title: string;
    readonly view: VoiceModeView;
    readonly deepLink: string | null;
  },
  resolve: MessageResolver,
): VoiceModeActivityProps {
  const { view } = input;
  return {
    title: input.title,
    status: resolve(VOICE_MODE_STATUS_LABEL[view.status]),
    phase: view.status,
    buttons: voiceModeActivityActions(view).map((action) => ({
      target: action,
      label: resolve(action === "pause" ? PAUSE_LABEL : VOICE_MODE_ACTION_LABEL[action]),
      systemImage: SYMBOL[action],
      prominent: action === view.gestures.press,
    })),
    endLabel: resolve(END_LABEL),
    deepLink: input.deepLink,
  };
}

export type VoiceModeActivityCommand = VoiceModeGesture | "pause" | "end";

/**
 * What a pressed button asks of voice mode now. The lock screen can lag behind, so a button whose
 * action no gesture does any more does nothing rather than whatever that gesture does now.
 */
export function voiceModeActivityCommand(
  target: string,
  view: VoiceModeView | null,
): VoiceModeActivityCommand | null {
  if (view === null) return null;
  if (target === VOICE_MODE_ACTIVITY_END) return "end";
  if (target === "pause") return view.status === "reading" ? "pause" : null;
  return isVoiceModeAction(target) ? gestureFor(view.gestures, target) : null;
}
