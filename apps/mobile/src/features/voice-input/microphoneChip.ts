import type { VoiceInputPhase } from "@t3tools/client-runtime/voice-input";

import type { VoiceModeStatus } from "../voice-mode/voiceModeMachine";

export type MicrophoneChipPhase = "opening" | "listening" | "transcribing" | "error";

/** What the one microphone chip shows: whose recording, and how far along it is. */
export type MicrophoneChip =
  | { readonly source: "dictation"; readonly phase: MicrophoneChipPhase }
  | { readonly source: "voiceMode"; readonly phase: Exclude<MicrophoneChipPhase, "error"> };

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

function voiceModePhase(status: VoiceModeStatus): Exclude<MicrophoneChipPhase, "error"> | null {
  switch (status) {
    case "opening":
      return "opening";
    case "listening":
      return "listening";
    case "transcribing":
      return "transcribing";
    default:
      return null;
  }
}

// An open microphone outranks a recording being written down, which outranks an error.
const RANK: Record<MicrophoneChipPhase, number> = {
  listening: 3,
  opening: 3,
  transcribing: 2,
  error: 1,
};

/**
 * The chip for dictation and voice mode alike, on every screen. Dictation's is left out while the
 * message box it records into is on screen, since that box shows its own recording.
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
