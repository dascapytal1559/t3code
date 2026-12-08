import { describe, expect, it } from "vite-plus/test";

import { resolveMicrophoneChip, voiceModeChipEnd } from "./microphoneChip";

const idle = { dictation: "idle", dictationBoxOnScreen: false, voiceMode: null } as const;

describe("resolveMicrophoneChip", () => {
  it("shows nothing while neither dictation nor voice mode is on", () => {
    expect(resolveMicrophoneChip(idle)).toBeNull();
  });

  it("stays up for voice mode while it is on with its microphone closed", () => {
    for (const status of ["waiting", "reading", "paused", "ready", "sending"] as const) {
      expect(resolveMicrophoneChip({ ...idle, voiceMode: status })).toEqual({
        source: "voiceMode",
        phase: "on",
      });
    }
  });

  it("gives the chip to dictation while voice mode only reads or waits", () => {
    expect(
      resolveMicrophoneChip({ ...idle, dictation: "recording", voiceMode: "reading" }),
    ).toEqual({ source: "dictation", phase: "listening" });
    expect(
      resolveMicrophoneChip({
        dictation: "recording",
        dictationBoxOnScreen: true,
        voiceMode: "waiting",
      }),
    ).toEqual({ source: "voiceMode", phase: "on" });
  });

  it("names dictation's phase as listening, transcribing, opening or error", () => {
    const phase = (
      dictation: "preparing" | "recording" | "transcribing" | "post-processing" | "error",
    ) => resolveMicrophoneChip({ ...idle, dictation });
    expect(phase("preparing")).toEqual({ source: "dictation", phase: "opening" });
    expect(phase("recording")).toEqual({ source: "dictation", phase: "listening" });
    expect(phase("transcribing")).toEqual({ source: "dictation", phase: "transcribing" });
    expect(phase("post-processing")).toEqual({ source: "dictation", phase: "transcribing" });
    expect(phase("error")).toEqual({ source: "dictation", phase: "error" });
  });

  it("names voice mode's phase in the same words, on every screen", () => {
    const phase = (voiceMode: "opening" | "listening" | "transcribing") =>
      resolveMicrophoneChip({ ...idle, voiceMode });
    expect(phase("opening")).toEqual({ source: "voiceMode", phase: "opening" });
    expect(phase("listening")).toEqual({ source: "voiceMode", phase: "listening" });
    expect(phase("transcribing")).toEqual({ source: "voiceMode", phase: "transcribing" });
  });

  it("leaves dictation out while its own message box shows the recording", () => {
    expect(
      resolveMicrophoneChip({ ...idle, dictation: "recording", dictationBoxOnScreen: true }),
    ).toBeNull();
    expect(
      resolveMicrophoneChip({
        dictation: "recording",
        dictationBoxOnScreen: true,
        voiceMode: "transcribing",
      }),
    ).toEqual({ source: "voiceMode", phase: "transcribing" });
  });

  it("shows whichever holds the microphone open when both are busy", () => {
    expect(
      resolveMicrophoneChip({ ...idle, dictation: "recording", voiceMode: "transcribing" }),
    ).toEqual({ source: "dictation", phase: "listening" });
    expect(
      resolveMicrophoneChip({ ...idle, dictation: "transcribing", voiceMode: "listening" }),
    ).toEqual({ source: "voiceMode", phase: "listening" });
    expect(
      resolveMicrophoneChip({ ...idle, dictation: "error", voiceMode: "transcribing" }),
    ).toEqual({ source: "voiceMode", phase: "transcribing" });
  });
});

describe("voiceModeChipEnd", () => {
  const closed = { press: "replay", doublePress: "reply", triplePress: null } as const;

  it("offers End whenever the microphone is closed and nothing is being written down", () => {
    expect(voiceModeChipEnd({ gestures: closed, busy: false })).toEqual({ kind: "end" });
  });

  it("keeps the way out of an open microphone, and a spinner while it works", () => {
    expect(
      voiceModeChipEnd({
        gestures: { press: "keep", doublePress: "send", triplePress: "discard" },
        busy: false,
      }),
    ).toEqual({ kind: "close", action: "keep", gesture: "press" });
    expect(
      voiceModeChipEnd({
        gestures: { press: null, doublePress: null, triplePress: "discard" },
        busy: true,
      }),
    ).toEqual({ kind: "close", action: "discard", gesture: "triplePress" });
    expect(voiceModeChipEnd({ gestures: closed, busy: true })).toEqual({ kind: "busy" });
  });
});
