import { describe, expect, it } from "vite-plus/test";

import {
  gestureFor,
  initialVoiceModeState,
  reduceVoiceMode,
  voiceModeGestures,
  voiceModeStatus,
  type VoiceModeEffect,
  type VoiceModeEvent,
  type VoiceModeState,
} from "./voiceModeMachine";

const A = { id: "A", text: "First sentence of A. Second sentence of A. Third." };
const B = { id: "B", text: "Message B." };
const C = { id: "C", text: "Message C." };

function label(effect: VoiceModeEffect): string {
  if (effect.type === "speak") return `speak:${effect.text}`;
  if (effect.type === "cue") return `cue:${effect.cue}`;
  return effect.type;
}

/** Plays events from the start, or on from an earlier run, and returns what the last one did. */
function play(events: ReadonlyArray<VoiceModeEvent>, from?: VoiceModeState) {
  let state = from ?? initialVoiceModeState(true);
  let effects: ReadonlyArray<string> = [];
  const all: string[] = [];
  for (const event of events) {
    const step = reduceVoiceMode(state, event);
    state = step.state;
    effects = step.effects.map(label);
    all.push(...effects);
  }
  return { state, effects, all, status: voiceModeStatus(state) };
}

const message = (value: typeof A): VoiceModeEvent => ({ type: "message", message: value });
const press: VoiceModeEvent = { type: "press" };
const doublePress: VoiceModeEvent = { type: "doublePress" };
const triplePress: VoiceModeEvent = { type: "triplePress" };
const recordingStarted: VoiceModeEvent = { type: "recordingStarted" };
const transcribed: VoiceModeEvent = { type: "transcribed" };
const sent: VoiceModeEvent = { type: "sent" };
const draft = (empty: boolean, byVoiceMode = false): VoiceModeEvent => ({
  type: "draftChanged",
  empty,
  byVoiceMode,
});
const finished = (utteranceId: string): VoiceModeEvent => ({ type: "speechFinished", utteranceId });
const progress = (utteranceId: string, offset: number): VoiceModeEvent => ({
  type: "speechProgress",
  utteranceId,
  offset,
});

/** Reading A, cut off inside its second sentence by two presses, with one recording kept. */
const repliedOnce = [
  message(A),
  progress("A#1", 30),
  doublePress,
  recordingStarted,
  press,
  transcribed,
];

describe("reading", () => {
  it("reads a message when it arrives and the next when that one ends", () => {
    const first = play([message(A), message(B)]);
    expect(first.all).toEqual([`speak:${A.text}`]);
    expect(first.status).toBe("reading");

    const second = play([finished("A#1")], first.state);
    expect(second.effects).toEqual([`speak:${B.text}`]);

    expect(play([finished("B#2")], second.state).status).toBe("waiting");
  });

  it("ignores the end of an utterance it already stopped", () => {
    const held = play([message(A), press, finished("A#1")]);
    expect(held.state.reader.kind).toBe("held");
  });

  it("drops the message being read and starts the next on a triple press", () => {
    const skipped = play([message(A), message(B), triplePress]);
    expect(skipped.effects).toEqual(["stopSpeech", "cue:skipped", `speak:${B.text}`]);

    const last = play([triplePress], skipped.state);
    expect(last.effects).toEqual(["stopSpeech", "cue:skipped"]);
    expect(last.status).toBe("waiting");
  });

  it("reads the last message again on a press with nothing else to do", () => {
    const again = play([message(B), finished("B#1"), press]);
    expect(again.effects).toEqual([`speak:${B.text}`]);
    expect(play([press], initialVoiceModeState(true)).effects).toEqual(["cue:nothing"]);
  });
});

describe("the on-screen controls", () => {
  it("reads one message on request, ahead of the queue, and stops it on request", () => {
    const asked = play([message(A), message(B), { type: "readNow", message: C }]);
    expect(asked.effects).toEqual(["stopSpeech", `speak:${C.text}`]);
    expect(asked.state.queue).toEqual([B]);

    expect(play([{ type: "skip" }], asked.state).effects).toEqual([
      "stopSpeech",
      "cue:skipped",
      `speak:${B.text}`,
    ]);
    expect(play([{ type: "skip" }], initialVoiceModeState(true)).effects).toEqual([]);
  });

  it("leaves a reply alone when asked to read", () => {
    expect(play([...repliedOnce, { type: "readNow", message: C }]).effects).toEqual([]);
  });

  it("offers the newest message on screen without reading it unasked", () => {
    const state = initialVoiceModeState(true, B);
    expect(voiceModeGestures(state).press).toBe("replay");
    expect(play([press], state).effects).toEqual([`speak:${B.text}`]);
  });

  it.each([
    { name: "waiting", events: [], gestures: [null, "reply", null] },
    { name: "reading", events: [message(A)], gestures: ["pause", "reply", "skip"] },
    { name: "paused", events: [message(A), press], gestures: ["resume", "reply", "skip"] },
    {
      name: "cut off",
      events: [message(A), { type: "outputLost" } as const],
      gestures: ["resume", "reply", "skip"],
    },
    { name: "opening", events: [doublePress], gestures: [null, null, "discard"] },
    {
      name: "listening",
      events: [doublePress, recordingStarted],
      gestures: ["keep", "send", "discard"],
    },
    {
      name: "transcribing",
      events: [doublePress, recordingStarted, press],
      gestures: ["another", null, "discard"],
    },
    { name: "a reply ready", events: repliedOnce, gestures: ["another", "send", "dropLast"] },
    {
      name: "typed words only",
      events: [draft(false)],
      gestures: [null, "reply", "send"],
    },
    { name: "sending", events: [...repliedOnce, doublePress], gestures: [null, null, null] },
  ])("labels the gestures while $name", ({ events, gestures }) => {
    const {
      press: one,
      doublePress: two,
      triplePress: three,
    } = voiceModeGestures(play(events).state);
    expect([one, two, three]).toEqual(gestures);
  });
});

describe("replying", () => {
  it("pauses the reading and opens the microphone on two presses, then keeps the recording on a press", () => {
    const opening = play([message(A), doublePress]);
    expect(opening.effects).toEqual(["stopSpeech", "startRecording"]);
    expect(opening.status).toBe("opening");

    const listening = play([recordingStarted], opening.state);
    expect(listening.effects).toEqual(["cue:listen"]);
    expect(listening.status).toBe("listening");

    const closing = play([press], listening.state);
    expect(closing.effects).toEqual(["finishRecording", "cue:captured"]);
    expect(play([transcribed], closing.state).status).toBe("ready");
  });

  it("sends on a double press, which ends the interrupted message and moves to the next", () => {
    const sending = play([...repliedOnce, message(B), doublePress]);
    expect(sending.effects).toEqual(["send"]);

    const next = play([sent], sending.state);
    expect(next.effects).toEqual(["cue:sent", `speak:${B.text}`]);
    expect(next.state.lastRead).toEqual(A);
  });

  it("waits for the next message when a reply is sent and nothing has arrived", () => {
    const waiting = play([...repliedOnce, doublePress, sent]);
    expect(waiting.status).toBe("waiting");
    expect(play([message(C)], waiting.state).effects).toEqual([`speak:${C.text}`]);
  });

  it("resumes the message from the sentence it was cut in once the reply box is empty", () => {
    const dropped = play([...repliedOnce, triplePress]);
    expect(dropped.effects).toEqual(["dropLastRecording", "cue:discarded"]);
    expect(dropped.status).toBe("ready");

    const resumed = play([draft(true, true)], dropped.state);
    expect(resumed.effects).toEqual(["speak:Second sentence of A. Third."]);
  });

  it("finishes the interrupted message when the reply box is emptied outside voice mode", () => {
    const elsewhere = play([...repliedOnce, message(B), draft(true)]);
    expect(elsewhere.effects).toEqual([`speak:${B.text}`]);
    expect(elsewhere.state.lastRead).toEqual(A);
    expect(play([draft(true)], play([...repliedOnce, draft(true)]).state).effects).toEqual([]);
  });

  it("counts a send that took the words without a message to show as sent", () => {
    const sending = play([...repliedOnce, doublePress, draft(true)]);
    const taken = play([{ type: "sendFailed" }], sending.state);
    expect(taken.effects).toEqual(["cue:sent"]);
    expect(taken.status).toBe("waiting");
  });

  it("holds several recordings, dropping only the newest on a triple press", () => {
    const two = play([...repliedOnce, press, recordingStarted, press, transcribed]);
    expect(two.state.recordings).toBe(2);

    const one = play([triplePress, draft(false)], two.state);
    expect(one.state.recordings).toBe(1);
    expect(one.status).toBe("ready");
    expect(play([doublePress], one.state).effects).toEqual(["send"]);
  });

  it("has nothing to drop once every recording is gone but typed words remain", () => {
    const typed = play([...repliedOnce, triplePress, draft(false), triplePress]);
    expect(typed.effects).toEqual(["cue:nothing"]);
    expect(typed.status).toBe("ready");
  });

  it("finishes the recording and sends it on a double press while recording", () => {
    const closing = play([message(A), doublePress, recordingStarted, doublePress]);
    expect(closing.effects).toEqual(["finishRecording", "cue:captured"]);
    expect(play([transcribed], closing.state).effects).toEqual(["send"]);
  });

  it("sends nothing on a double press while transcribing, and keeps the words once they land", () => {
    const pressed = play([message(A), doublePress, recordingStarted, press, doublePress]);
    expect(pressed.effects).toEqual(["cue:nothing"]);
    const landed = play([transcribed], pressed.state);
    expect(landed.effects).toEqual([]);
    expect(landed.status).toBe("ready");
  });

  it("starts another recording as soon as the one being transcribed lands", () => {
    const queued = play([message(A), doublePress, recordingStarted, press, press, transcribed]);
    expect(queued.effects).toEqual(["startRecording"]);
    expect(queued.state.recordings).toBe(1);
  });

  it.each([
    { name: "while the microphone opens", events: [message(A), doublePress, triplePress] },
    { name: "while recording", events: [message(A), doublePress, recordingStarted, triplePress] },
    {
      name: "while transcribing",
      events: [message(A), doublePress, recordingStarted, press, triplePress],
    },
  ])("throws the recording away on a triple press $name and resumes reading", ({ events }) => {
    expect(play(events).effects).toEqual(["cancelRecording", "cue:discarded", `speak:${A.text}`]);
  });

  it("keeps earlier recordings when the one in progress is thrown away", () => {
    const kept = play([...repliedOnce, press, recordingStarted, triplePress]);
    expect(kept.effects).toEqual(["cancelRecording", "cue:discarded"]);
    expect(kept.status).toBe("ready");
  });

  it("holds messages that arrive during a reply until it is sent", () => {
    const during = play([...repliedOnce, message(B)]);
    expect(during.effects).toEqual([]);
    expect(during.state.queue).toEqual([B]);
  });

  it("records a new prompt on two presses with nothing being read, and sends it", () => {
    const prompt = play([doublePress, recordingStarted, press, transcribed, doublePress, sent]);
    expect(prompt.all).toEqual([
      "startRecording",
      "cue:listen",
      "finishRecording",
      "cue:captured",
      "send",
      "cue:sent",
    ]);
  });

  it("ignores gestures while a reply is being sent", () => {
    const sending = play([...repliedOnce, doublePress]);
    for (const gesture of [press, doublePress, triplePress]) {
      expect(play([gesture], sending.state).effects).toEqual([]);
    }
  });
});

describe("failures", () => {
  it.each([
    { name: "a recording that would not start", events: [message(A), doublePress] },
    {
      name: "a failed transcription",
      events: [message(A), doublePress, recordingStarted, press],
    },
  ])("sounds the error and resumes reading after $name", ({ events }) => {
    expect(play([...events, { type: "recordingFailed" }]).effects).toEqual([
      "cue:error",
      `speak:${A.text}`,
    ]);
  });

  it("treats a silent recording as nothing said", () => {
    const silent = play([message(A), doublePress, recordingStarted, press, { type: "noSpeech" }]);
    expect(silent.effects).toEqual(["cue:nothing", `speak:${A.text}`]);

    const withEarlier = play([
      ...repliedOnce,
      press,
      recordingStarted,
      doublePress,
      { type: "noSpeech" },
    ]);
    expect(withEarlier.effects).toEqual(["send"]);
  });

  it("returns to the reply when sending fails", () => {
    const failed = play([...repliedOnce, doublePress, { type: "sendFailed" }]);
    expect(failed.effects).toEqual(["cue:error"]);
    expect(failed.status).toBe("ready");
  });

  it("keeps what was said when the recorder stops by itself", () => {
    const ended = play([doublePress, recordingStarted, { type: "recordingEnded" }]);
    expect(ended.effects).toEqual(["cue:captured"]);
    expect(ended.status).toBe("transcribing");
  });
});

describe("losing the headphones", () => {
  it("stops reading, holds new messages, and picks up again on a press", () => {
    const lost = play([message(A), progress("A#1", 30), { type: "outputLost" }, message(B)]);
    expect(lost.all).toEqual([`speak:${A.text}`, "stopSpeech"]);
    expect(lost.status).toBe("paused");

    expect(play([press], lost.state).effects).toEqual(["speak:Second sentence of A. Third."]);
  });

  it("resumes by itself when the audio comes back", () => {
    const back = play([message(A), { type: "outputLost" }, { type: "outputRestored" }]);
    expect(back.effects).toEqual([`speak:${A.text}`]);
  });

  it("keeps a recording in progress", () => {
    const lost = play([doublePress, recordingStarted, { type: "outputLost" }]);
    expect(lost.effects).toEqual(["finishRecording"]);
    expect(lost.status).toBe("transcribing");
  });

  it("drops another recording asked for while one was transcribing", () => {
    const lost = play([
      doublePress,
      recordingStarted,
      press,
      press,
      { type: "outputLost" },
      transcribed,
    ]);
    expect(lost.effects).toEqual([]);
    expect(lost.status).toBe("ready");
  });

  it("closes a microphone that was still opening", () => {
    const lost = play([message(A), doublePress, { type: "outputLost" }]);
    expect(lost.effects).toEqual(["cancelRecording"]);
    expect(lost.status).toBe("paused");
    expect(play([recordingStarted], lost.state).effects).toEqual([]);
  });
});

describe("pausing", () => {
  it("holds the message being read on a press, keeps new ones waiting, and plays it from its sentence on the next", () => {
    const paused = play([message(A), progress("A#1", 30), press, message(B)]);
    expect(paused.effects).toEqual([]);
    expect(paused.all).toEqual([`speak:${A.text}`, "stopSpeech"]);
    expect(paused.status).toBe("paused");

    const resumed = play([press], paused.state);
    expect(resumed.effects).toEqual(["speak:Second sentence of A. Third."]);
    expect(resumed.status).toBe("reading");
  });

  it("stays paused when the sound that cut the message off ends", () => {
    const cutOff = play([
      message(A),
      { type: "speechStopped", utteranceId: "A#1", replaced: true },
    ]);
    const paused = play([press, finished("preview")], cutOff.state);
    expect(paused.all).toEqual([]);
    expect(paused.status).toBe("paused");
  });
});

describe("the press map", () => {
  it("replies over a paused message with two presses, and reads it on once the reply is thrown away", () => {
    const paused = play([message(A), progress("A#1", 30), press]);
    const replying = play([doublePress], paused.state);
    expect(replying.effects).toEqual(["startRecording"]);
    const back = play([recordingStarted, triplePress], replying.state);
    expect(back.effects).toEqual([
      "cancelRecording",
      "cue:discarded",
      "speak:Second sentence of A. Third.",
    ]);
  });

  it.each([
    { name: "waiting", from: initialVoiceModeState(true) },
    { name: "waiting, a message to read again", from: initialVoiceModeState(true, B) },
    { name: "waiting, words typed", from: initialVoiceModeState(false) },
    { name: "reading", from: play([message(A)]).state },
    { name: "paused", from: play([message(A), press]).state },
  ])("starts a reply on two presses while $name", ({ from }) => {
    expect(voiceModeGestures(from).doublePress).toBe("reply");
    expect(play([doublePress], from).status).toBe("opening");
  });

  it("does what each gesture is labelled with, in every state", () => {
    const states = [
      initialVoiceModeState(true),
      initialVoiceModeState(true, B),
      play([draft(false)]).state,
      play([message(A)]).state,
      play([message(A), press]).state,
      play([message(A), { type: "speechStopped", utteranceId: "A#1", replaced: true }]).state,
      play([doublePress]).state,
      play([doublePress, recordingStarted]).state,
      play([doublePress, recordingStarted, press]).state,
      play(repliedOnce).state,
      play([...repliedOnce, doublePress]).state,
    ];
    const did = (step: ReturnType<typeof reduceVoiceMode>) => step.effects.map(label).join(",");
    for (const state of states) {
      const gestures = voiceModeGestures(state);
      for (const gesture of [press, doublePress, triplePress] as const) {
        const action = gestures[gesture.type];
        const step = reduceVoiceMode(state, gesture);
        if (action === null) {
          expect(["", "cue:nothing"]).toContain(did(step));
        } else {
          expect(step.state === state && step.effects.length === 0).toBe(false);
        }
      }
    }
  });
});

describe("a pressed gesture stays busy until its result shows", () => {
  const recording = [doublePress, recordingStarted];

  it("holds Done through the writing down, while the headphones' press still adds more", () => {
    const closing = play([...recording, press]);
    expect(closing.status).toBe("transcribing");
    expect(closing.state.busy).toEqual({ gesture: "press", action: "keep" });
    expect(voiceModeGestures(closing.state).press).toBe("another");
    expect(play([transcribed], closing.state).state.busy).toBeNull();
  });

  it("holds Send through the writing down and the sending, and lets go once it is sent", () => {
    const busy = { gesture: "doublePress", action: "send" };
    const closing = play([...recording, doublePress]);
    expect(closing.state.busy).toEqual(busy);
    const sending = play([transcribed], closing.state);
    expect(sending.status).toBe("sending");
    expect(sending.state.busy).toEqual(busy);
    // The next message starting to load is not the send's to show.
    const next = play([message(B), sent], sending.state);
    expect(next.state.reader.kind).toBe("speaking");
    expect(next.state.busy).toBeNull();
  });

  it("holds Reply and Add more until the microphone is open", () => {
    const opening = play([doublePress]);
    expect(opening.state.busy).toEqual({ gesture: "doublePress", action: "reply" });
    expect(play([recordingStarted], opening.state).state.busy).toBeNull();

    const more = play([...repliedOnce, press]);
    expect(more.state.busy).toEqual({ gesture: "press", action: "another" });
    expect(play([recordingStarted], more.state).state.busy).toBeNull();
  });

  it("follows a second gesture pressed while the first is under way", () => {
    const another = play([...recording, press, press]);
    expect(another.state.busy).toEqual({ gesture: "press", action: "another" });
    const reopening = play([transcribed], another.state);
    expect(reopening.status).toBe("opening");
    expect(reopening.state.busy).toEqual({ gesture: "press", action: "another" });

    // Two Action button presses begun while recording, the first of which closed the microphone.
    const sendInstead = play([
      ...recording,
      press,
      { type: "pressRun", gesture: "doublePress", action: "send" },
    ]);
    expect(sendInstead.state.busy).toEqual({ gesture: "doublePress", action: "send" });
  });

  it("holds Send pressed with typed words and nothing being read", () => {
    expect(play([draft(false), triplePress]).state.busy).toEqual({
      gesture: "triplePress",
      action: "send",
    });
  });

  it("holds Read last, Play and Skip until the voice is heard", () => {
    const replaying = play([press], initialVoiceModeState(true, B));
    expect(replaying.state.busy).toEqual({ gesture: "press", action: "replay" });
    const heard = play([progress("B#1", 0)], replaying.state);
    expect(heard.state.busy).toBeNull();
    expect(heard.state.reader).toMatchObject({ kind: "speaking", begun: true });

    const resuming = play([message(A), progress("A#1", 0), press, press]);
    expect(resuming.state.busy).toEqual({ gesture: "press", action: "resume" });
    expect(play([finished("A#2")], resuming.state).state.busy).toBeNull();

    const skipping = play([message(A), message(B), progress("A#1", 0), triplePress]);
    expect(skipping.state.busy).toEqual({ gesture: "triplePress", action: "skip" });
    expect(play([progress("B#2", 0)], skipping.state).state.busy).toBeNull();
    expect(play([message(A), progress("A#1", 0), triplePress]).state.busy).toBeNull();
  });

  it("lets go when the action fails", () => {
    const failed = play([...recording, press, { type: "recordingFailed" }]);
    expect(failed.state.busy).toBeNull();
    const refused = play([...repliedOnce, doublePress, { type: "sendFailed" }]);
    expect(refused.status).toBe("ready");
    expect(refused.state.busy).toBeNull();
  });

  it.each([
    { name: "Pause", events: [message(A), press] },
    { name: "Discard", events: [...recording, triplePress] },
    { name: "Undo last", events: [...repliedOnce, triplePress] },
  ])("never holds $name, which acts at once", ({ events }) => {
    expect(play(events).state.busy).toBeNull();
  });

  it("holds nothing that no gesture asked for", () => {
    expect(play([...recording, { type: "recordingEnded" }]).state.busy).toBeNull();
    expect(play([message(A)]).state.busy).toBeNull();
  });
});

describe("gestureFor", () => {
  it("finds the gesture that does an action right now, and none for an action no gesture does", () => {
    const recording = play([doublePress, recordingStarted]).state;
    const gestures = voiceModeGestures(recording);
    expect(gestureFor(gestures, "keep")).toBe("press");
    expect(gestureFor(gestures, "send")).toBe("doublePress");
    expect(gestureFor(gestures, "discard")).toBe("triplePress");
    expect(gestureFor(gestures, "reply")).toBeNull();
  });
});
