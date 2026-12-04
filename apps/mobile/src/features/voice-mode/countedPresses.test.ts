import { describe, expect, it } from "vite-plus/test";

import { voiceModeActionButtonWindow } from "./actionButtonWindow";
import { firstPressActsAtOnce, gestureOfPresses, pressLimit } from "./countedPresses";
import {
  initialVoiceModeState,
  reduceVoiceMode,
  voiceModeStatus,
  type VoiceModeEvent,
  type VoiceModeState,
} from "./voiceModeMachine";

const A = { id: "A", text: "Message A." };

function after(
  events: ReadonlyArray<VoiceModeEvent>,
  from = initialVoiceModeState(true),
): VoiceModeState {
  return events.reduce((state, event) => reduceVoiceMode(state, event).state, from);
}

const press: VoiceModeEvent = { type: "press" };
const recordingStarted: VoiceModeEvent = { type: "recordingStarted" };
const transcribed: VoiceModeEvent = { type: "transcribed" };

const states = {
  reading: after([{ type: "message", message: A }]),
  paused: after([{ type: "message", message: A }, { type: "pause" }]),
  waiting: after([]),
  "waiting, a message to read again": initialVoiceModeState(true, A),
  "waiting, words typed": initialVoiceModeState(false),
  opening: after([press]),
  listening: after([press, recordingStarted]),
  transcribing: after([press, recordingStarted, press]),
  ready: after([press, recordingStarted, press, transcribed]),
  sending: after([press, recordingStarted, { type: "doublePress" }, transcribed]),
};

describe("counted presses", () => {
  it("covers every status", () => {
    expect(new Set(Object.values(states).map(voiceModeStatus))).toEqual(
      new Set([
        "reading",
        "paused",
        "waiting",
        "opening",
        "listening",
        "transcribing",
        "ready",
        "sending",
      ]),
    );
  });

  it.each([
    { state: "reading", limit: 3, atOnce: false },
    { state: "paused", limit: 3, atOnce: false },
    { state: "waiting", limit: 1, atOnce: true },
    { state: "waiting, a message to read again", limit: 3, atOnce: false },
    { state: "waiting, words typed", limit: 2, atOnce: false },
    { state: "opening", limit: 3, atOnce: false },
    { state: "listening", limit: 3, atOnce: true },
    { state: "transcribing", limit: 3, atOnce: true },
    { state: "ready", limit: 3, atOnce: false },
    { state: "sending", limit: 1, atOnce: false },
  ] as const)(
    "while $state, ends a run at $limit presses, and the first acts at once: $atOnce",
    ({ state, limit, atOnce }) => {
      expect(pressLimit(states[state])).toBe(limit);
      expect(firstPressActsAtOnce(states[state])).toBe(atOnce);
    },
  );

  it("makes the stem's gestures from one, two and three presses", () => {
    expect([1, 2, 3].map(gestureOfPresses)).toEqual(["press", "doublePress", "triplePress"]);
  });
});

describe("voiceModeActionButtonWindow", () => {
  it("is two seconds unless set", () => {
    expect(voiceModeActionButtonWindow({})).toBe(2000);
    expect(voiceModeActionButtonWindow({ voiceModeActionButtonWindow: 1500 })).toBe(1500);
  });
});
