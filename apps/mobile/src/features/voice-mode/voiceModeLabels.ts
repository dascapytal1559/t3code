import { msg } from "gt-react-native";

import type { VoiceModeAction, VoiceModeStatus } from "./voiceModeMachine";

export const VOICE_MODE_STATUS_LABEL: Record<VoiceModeStatus, string> = {
  waiting: msg("Waiting for the next message"),
  reading: msg("Reading", { $context: "voice mode status" }),
  paused: msg("Paused", { $context: "voice mode status" }),
  opening: msg("Opening the microphone"),
  listening: msg("Listening", { $context: "voice mode status" }),
  transcribing: msg("Writing down what you said"),
  ready: msg("Reply ready", { $context: "voice mode status" }),
  sending: msg("Sending", { $context: "voice mode status" }),
};

/** What each gesture does, as the shelf's buttons and the lock screen's name it. */
export const VOICE_MODE_ACTION_LABEL: Record<VoiceModeAction, string> = {
  reply: msg("Reply", { $context: "voice mode action" }),
  keep: msg("Done", { $context: "voice mode action" }),
  another: msg("Add more", { $context: "voice mode action" }),
  pause: msg("Pause", { $context: "voice mode action" }),
  resume: msg("Play", { $context: "voice mode action" }),
  skip: msg("Skip", { $context: "voice mode action" }),
  send: msg("Send", { $context: "voice mode action" }),
  discard: msg("Discard", { $context: "voice mode action" }),
  dropLast: msg("Undo last", { $context: "voice mode action" }),
  replay: msg("Read last", { $context: "voice mode action" }),
};
