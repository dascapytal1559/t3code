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

export interface VoiceModeActivitySlot {
  readonly gesture: VoiceModeGesture;
  readonly action: VoiceModeAction;
  /** Pressed and still under way. */
  readonly busy: boolean;
}

/**
 * The buttons, in the shelf's order (three presses, one, two) so the hand finds the same place. A
 * gesture still busy with what it was pressed for shows that, as the shelf does.
 */
export function voiceModeActivitySlots(view: VoiceModeView): ReadonlyArray<VoiceModeActivitySlot> {
  const { press, doublePress, triplePress } = view.gestures;
  const slots = [
    { gesture: "triplePress", action: triplePress === doublePress ? null : triplePress },
    { gesture: "press", action: press },
    { gesture: "doublePress", action: doublePress },
  ] as const;
  return slots.flatMap(({ gesture, action }) => {
    const busy = view.busy?.gesture === gesture ? view.busy.action : null;
    const shown = busy ?? action;
    return shown === null ? [] : [{ gesture, action: shown, busy: busy !== null }];
  });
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
    buttons: voiceModeActivitySlots(view).map(({ gesture, action, busy }) => ({
      target: action,
      label: resolve(VOICE_MODE_ACTION_LABEL[action]),
      // A Live Activity cannot animate a spinner.
      systemImage: busy ? "hourglass" : SYMBOL[action],
      prominent: gesture === "press",
      busy,
    })),
    endLabel: resolve(END_LABEL),
    deepLink: input.deepLink,
  };
}

export type VoiceModeActivityCommand = VoiceModeGesture | "end";

/**
 * What a pressed button asks of voice mode now. The lock screen can lag behind, so a button whose
 * action no gesture does any more does nothing rather than whatever that gesture does now, and
 * neither does one whose gesture is still busy with what it was last pressed for.
 */
export function voiceModeActivityCommand(
  target: string,
  view: VoiceModeView | null,
): VoiceModeActivityCommand | null {
  if (view === null) return null;
  if (target === VOICE_MODE_ACTIVITY_END) return "end";
  if (!isVoiceModeAction(target)) return null;
  const gesture = gestureFor(view.gestures, target);
  return gesture === view.busy?.gesture ? null : gesture;
}
