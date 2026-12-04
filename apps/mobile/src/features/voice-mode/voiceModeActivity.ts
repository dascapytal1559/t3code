import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type {
  VoiceModeActivityButtonProps,
  VoiceModeActivityProps,
} from "../../widgets/VoiceModeActivity";
import { VOICE_MODE_ACTION_LABEL, VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { gestureFor, type VoiceModeAction, type VoiceModeGesture } from "./voiceModeMachine";
import type { VoiceModeView } from "./voiceModeSession";

/** The End button's target, written out in the layout, which cannot import it. */
export const VOICE_MODE_ACTIVITY_END = "end";

const END_LABEL = msg("End voice mode");

const SYMBOL: Record<VoiceModeAction, VoiceModeActivityButtonProps["systemImage"]> = {
  reply: "mic.fill",
  keep: "checkmark",
  another: "mic.badge.plus",
  pause: "pause.fill",
  resume: "play.fill",
  skip: "forward.end.fill",
  send: "arrow.up",
  discard: "trash",
  dropLast: "arrow.uturn.backward",
  replay: "arrow.clockwise",
};

function isVoiceModeAction(value: string): value is VoiceModeAction {
  return Object.hasOwn(VOICE_MODE_ACTION_LABEL, value);
}

/** The buttons, in the shelf's order (three presses, one, two) so the hand finds the same place. */
export function voiceModeActivityActions(view: VoiceModeView): ReadonlyArray<VoiceModeAction> {
  const { press, doublePress, triplePress } = view.gestures;
  return [triplePress === doublePress ? null : triplePress, press, doublePress].filter(
    (action): action is VoiceModeAction => action !== null,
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
      label: resolve(VOICE_MODE_ACTION_LABEL[action]),
      systemImage: SYMBOL[action],
      prominent: action === view.gestures.press,
    })),
    endLabel: resolve(END_LABEL),
    deepLink: input.deepLink,
  };
}

export type VoiceModeActivityCommand = VoiceModeGesture | "end";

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
  return isVoiceModeAction(target) ? gestureFor(view.gestures, target) : null;
}
