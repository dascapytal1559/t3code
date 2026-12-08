import type { VoiceInputPhase } from "@t3tools/client-runtime/voice-input";

import type { VoiceModeGestures, VoiceModeStatus } from "../voice-mode/voiceModeMachine";

export type MicrophoneChipPhase = "opening" | "listening" | "transcribing" | "error";

/** Voice mode is on with its microphone closed: reading, waiting, paused, or sending. */
export type VoiceModeChipPhase = Exclude<MicrophoneChipPhase, "error"> | "on";

/** What the one microphone chip shows: whose recording, and how far along it is. */
export type MicrophoneChip =
  | { readonly source: "dictation"; readonly phase: MicrophoneChipPhase }
  | { readonly source: "voiceMode"; readonly phase: VoiceModeChipPhase };

function dictationPhase(phase: VoiceInputPhase): MicrophoneChipPhase | null {
  switch (phase) {
    case "idle":
      return null;
    case "preparing":
      return "opening";
    case "recording":
      return "listening";
    case "transcribing":
    case "post-processing":
      return "transcribing";
    case "error":
      return "error";
  }
}

function voiceModePhase(status: VoiceModeStatus): VoiceModeChipPhase {
  switch (status) {
    case "opening":
      return "opening";
    case "listening":
      return "listening";
    case "transcribing":
      return "transcribing";
    default:
      return "on";
  }
}

// An open microphone outranks a recording being written down, which outranks an error, which
// outranks voice mode merely being on.
const RANK: Record<MicrophoneChipPhase | "on", number> = {
  listening: 3,
  opening: 3,
  transcribing: 2,
  error: 1,
  on: 0,
};

/**
 * The chip for dictation and voice mode alike, on every screen. Voice mode's stays up for as long
 * as it is on, naming its agent wherever the app is. Dictation's is left out while the message box
 * it records into is on screen, since that box shows its own recording.
 */
export function resolveMicrophoneChip(input: {
  readonly dictation: VoiceInputPhase;
  readonly dictationBoxOnScreen: boolean;
  readonly voiceMode: VoiceModeStatus | null;
}): MicrophoneChip | null {
  const dictation = input.dictationBoxOnScreen ? null : dictationPhase(input.dictation);
  const voiceMode = input.voiceMode === null ? null : voiceModePhase(input.voiceMode);
  if (voiceMode !== null && (dictation === null || RANK[voiceMode] >= RANK[dictation])) {
    return { source: "voiceMode", phase: voiceMode };
  }
  return dictation === null ? null : { source: "dictation", phase: dictation };
}

/**
 * The control at the end of the opened voice mode chip: the way out of an open microphone (keep
 * what was said, or drop a recording still opening), a spinner while it works, and otherwise End,
 * so voice mode can be turned off from any screen, even once its thread is gone.
 */
export type VoiceModeChipEnd =
  | {
      readonly kind: "close";
      readonly action: "keep" | "discard";
      readonly gesture: "press" | "triplePress";
    }
  | { readonly kind: "busy" }
  | { readonly kind: "end" };

export function voiceModeChipEnd(input: {
  readonly gestures: VoiceModeGestures;
  readonly busy: boolean;
}): VoiceModeChipEnd {
  if (input.gestures.press === "keep") return { kind: "close", action: "keep", gesture: "press" };
  if (input.gestures.triplePress === "discard") {
    return { kind: "close", action: "discard", gesture: "triplePress" };
  }
  return input.busy ? { kind: "busy" } : { kind: "end" };
}
