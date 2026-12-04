import { msg, type Msg } from "gt-react-native";

import type { VoiceModeAction, VoiceModeStatus } from "./voiceModeMachine";

export const VOICE_MODE_STATUS_LABEL: Record<VoiceModeStatus, string | Msg> = {
  waiting: msg("Waiting for the next message"),
  reading: msg({ context: "voice mode status" })`Reading`,
  paused: msg({ context: "voice mode status" })`Paused`,
  opening: msg("Opening the microphone"),
  listening: msg({ context: "voice mode status" })`Listening`,
  transcribing: msg("Writing down what you said"),
  ready: msg({ context: "voice mode status" })`Reply ready`,
  sending: msg({ context: "voice mode status" })`Sending`,
};

/** What each gesture does, as the shelf's buttons and the lock screen's name it. */
export const VOICE_MODE_ACTION_LABEL: Record<VoiceModeAction, string | Msg> = {
  reply: msg({ context: "voice mode action" })`Reply`,
  keep: msg({ context: "voice mode action" })`Done`,
  another: msg({ context: "voice mode action" })`Add more`,
  pause: msg({ context: "voice mode action" })`Pause`,
  resume: msg({ context: "voice mode action" })`Play`,
  skip: msg({ context: "voice mode action" })`Skip`,
  send: msg({ context: "voice mode action" })`Send`,
  discard: msg({ context: "voice mode action" })`Discard`,
  dropLast: msg({ context: "voice mode action" })`Undo last`,
  replay: msg({ context: "voice mode action" })`Read last`,
};
