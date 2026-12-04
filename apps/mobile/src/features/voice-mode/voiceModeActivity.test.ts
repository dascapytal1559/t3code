import { describe, expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import {
  voiceModeActivityActions,
  voiceModeActivityCommand,
  voiceModeActivityProps,
} from "./voiceModeActivity";
import {
  initialVoiceModeState,
  reduceVoiceMode,
  voiceModeGestures,
  voiceModeStatus,
  type VoiceModeEvent,
} from "./voiceModeMachine";
import type { VoiceModeView } from "./voiceModeSession";

const A = { id: "A", text: "First sentence of A. Second sentence of A." };

function viewAfter(events: ReadonlyArray<VoiceModeEvent>, draftEmpty = true): VoiceModeView {
  let state = initialVoiceModeState(draftEmpty, A);
  for (const event of events) state = reduceVoiceMode(state, event).state;
  return {
    status: voiceModeStatus(state),
    gestures: voiceModeGestures(state),
    readingId: null,
    waiting: state.queue.length,
    recordings: state.recordings,
    lastCommand: null,
    output: null,
    input: null,
    received: [],
    problem: null,
  };
}

const press: VoiceModeEvent = { type: "press" };
const doublePress: VoiceModeEvent = { type: "doublePress" };
const recordingStarted: VoiceModeEvent = { type: "recordingStarted" };
const reading = viewAfter([{ type: "message", message: A }]);
const recording = viewAfter([doublePress, recordingStarted]);

describe("the lock screen's buttons", () => {
  it.each([
    { state: "reading", view: reading, actions: ["skip", "pause", "reply"] },
    {
      state: "paused",
      view: viewAfter([{ type: "message", message: A }, press]),
      actions: ["skip", "resume", "reply"],
    },
    { state: "waiting", view: viewAfter([]), actions: ["replay", "reply"] },
    {
      state: "waiting with a draft",
      view: viewAfter([], false),
      actions: ["send", "replay", "reply"],
    },
    { state: "recording", view: recording, actions: ["discard", "keep", "send"] },
    {
      state: "a reply ready",
      view: viewAfter([doublePress, recordingStarted, press, { type: "transcribed" }]),
      actions: ["dropLast", "another", "send"],
    },
    {
      state: "sending",
      view: viewAfter([doublePress, recordingStarted, doublePress, { type: "transcribed" }]),
      actions: [],
    },
  ])("offers what $state allows, in the shelf's order", ({ view, actions }) => {
    expect(voiceModeActivityActions(view)).toEqual(actions);
  });

  it("labels each button as the shelf does and marks the one press", () => {
    const props = voiceModeActivityProps({ title: "Albert", view: recording, deepLink: null }, m);
    expect(props.status).toBe("Listening");
    expect(
      props.buttons.map(({ target, label, prominent }) => ({ target, label, prominent })),
    ).toEqual([
      { target: "discard", label: "Discard", prominent: false },
      { target: "keep", label: "Done", prominent: true },
      { target: "send", label: "Send", prominent: false },
    ]);
  });
});

describe("a pressed button", () => {
  it("drives the gesture that does its action now", () => {
    expect(voiceModeActivityCommand("keep", recording)).toBe("press");
    expect(voiceModeActivityCommand("send", recording)).toBe("doublePress");
    expect(voiceModeActivityCommand("discard", recording)).toBe("triplePress");
    expect(voiceModeActivityCommand("pause", reading)).toBe("press");
    expect(voiceModeActivityCommand("reply", reading)).toBe("doublePress");
    expect(voiceModeActivityCommand("skip", reading)).toBe("triplePress");
  });

  it("does nothing when the lock screen showed a state that has passed", () => {
    // Two presses while reading reply; a stale Send must not reply instead.
    expect(voiceModeActivityCommand("send", reading)).toBeNull();
    expect(voiceModeActivityCommand("pause", recording)).toBeNull();
    expect(voiceModeActivityCommand("keep", null)).toBeNull();
    expect(voiceModeActivityCommand("__expo_widgets_target_0", recording)).toBeNull();
  });

  it("ends voice mode from End in any state", () => {
    expect(voiceModeActivityCommand("end", recording)).toBe("end");
    expect(voiceModeActivityCommand("end", viewAfter([]))).toBe("end");
  });
});
