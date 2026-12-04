import { describe, expect, it } from "vite-plus/test";

import {
  actionButtonLimit,
  actionButtonPlan,
  actionButtonPressed,
  actionButtonSettled,
  type ActionButtonStep,
} from "./actionButton";
import { voiceModeActionButtonWindow } from "./actionButtonWindow";
import {
  initialVoiceModeState,
  reduceVoiceMode,
  voiceModeStatus,
  type VoiceModeEvent,
  type VoiceModeState,
} from "./voiceModeMachine";

const A = { id: "A", text: "Message A." };

function after(...events: ReadonlyArray<VoiceModeEvent>): VoiceModeState {
  return events.reduce(
    (state, event) => reduceVoiceMode(state, event).state,
    initialVoiceModeState(true),
  );
}

const reading = after({ type: "message", message: A });
const paused = after({ type: "message", message: A }, { type: "pause" });
const waiting = after();
const opening = after({ type: "press" });
const listening = after({ type: "press" }, { type: "recordingStarted" });
const transcribing = after({ type: "press" }, { type: "recordingStarted" }, { type: "press" });
const ready = after(
  { type: "press" },
  { type: "recordingStarted" },
  { type: "press" },
  { type: "transcribed" },
);
const sending = after(
  { type: "press" },
  { type: "recordingStarted" },
  { type: "send" },
  { type: "transcribed" },
);

/** What one, two and three presses do, as `at once` and `when the window closes`. */
function runs(state: VoiceModeState) {
  const plan = actionButtonPlan(state);
  const names = (step: ActionButtonStep) =>
    step.map((event) => (event === "nothing" ? "nothing" : event.type)).join("+") || "-";
  return {
    limit: actionButtonLimit(plan),
    one: `${names(actionButtonPressed(plan, 1))} / ${names(actionButtonSettled(plan, 1))}`,
    two: `${names(actionButtonPressed(plan, 2))} / ${names(actionButtonSettled(plan, 2))}`,
    three: names(actionButtonPressed(plan, 3)),
  };
}

describe("actionButtonPlan", () => {
  it("is read from the state voice mode is in", () => {
    expect(voiceModeStatus(reading)).toBe("reading");
    expect(voiceModeStatus(paused)).toBe("paused");
    expect(voiceModeStatus(waiting)).toBe("waiting");
    expect(voiceModeStatus(opening)).toBe("opening");
    expect(voiceModeStatus(listening)).toBe("listening");
    expect(voiceModeStatus(transcribing)).toBe("transcribing");
    expect(voiceModeStatus(ready)).toBe("ready");
    expect(voiceModeStatus(sending)).toBe("sending");
  });

  it("pauses the reading at once; two start a reply and three skip, once no further press can come", () => {
    expect(runs(reading)).toEqual({
      limit: 3,
      one: "pause / -",
      two: "- / reply",
      three: "skip+resume",
    });
  });

  it("keeps a paused message paused until a lone press resumes it", () => {
    expect(runs(paused)).toEqual({ limit: 3, one: "- / resume", two: "- / reply", three: "skip" });
  });

  it("starts a reply at the second press while waiting, where a third would mean nothing", () => {
    expect(runs(waiting)).toEqual({
      limit: 2,
      one: "- / nothing",
      two: "reply / reply",
      three: "-",
    });
  });

  it("keeps a recording at once; two send it and three throw it away", () => {
    expect(runs(listening)).toEqual({
      limit: 3,
      one: "press / -",
      two: "- / send",
      three: "discard",
    });
  });

  it("records more or throws the newest recording away from a reply that is written down or ready", () => {
    const expected = { limit: 3, one: "- / nothing", two: "- / reply", three: "discard" };
    expect(runs(transcribing)).toEqual(expected);
    expect(runs(ready)).toEqual(expected);
  });

  it("has nothing to do while the microphone opens or the reply goes out", () => {
    const expected = { limit: 1, one: "nothing / -", two: "- / -", three: "-" };
    expect(runs(opening)).toEqual(expected);
    expect(runs(sending)).toEqual(expected);
  });
});

describe("voiceModeActionButtonWindow", () => {
  it("is two seconds unless set", () => {
    expect(voiceModeActionButtonWindow({})).toBe(2000);
    expect(voiceModeActionButtonWindow({ voiceModeActionButtonWindow: 1500 })).toBe(1500);
  });
});
