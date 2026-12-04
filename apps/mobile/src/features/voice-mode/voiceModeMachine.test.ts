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

/** Reading A, cut off inside its second sentence by a press, with one recording kept. */
const repliedOnce = [message(A), progress("A#1", 30), press, recordingStarted, press, transcribed];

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

  it.each([{ gesture: doublePress }, { gesture: triplePress }])(
    "drops the message being read and starts the next on $gesture.type",
    ({ gesture }) => {
      const skipped = play([message(A), message(B), gesture]);
      expect(skipped.effects).toEqual(["stopSpeech", "cue:skipped", `speak:${B.text}`]);

      const last = play([gesture], skipped.state);
      expect(last.effects).toEqual(["stopSpeech", "cue:skipped"]);
      expect(last.status).toBe("waiting");
    },
  );

  it("reads the last message again on a triple press with nothing else to do", () => {
    const again = play([message(B), finished("B#1"), triplePress]);
    expect(again.effects).toEqual([`speak:${B.text}`]);
    expect(play([doublePress], initialVoiceModeState(true)).effects).toEqual(["cue:nothing"]);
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
    expect(voiceModeGestures(state).triplePress).toBe("replay");
    expect(play([triplePress], state).effects).toEqual([`speak:${B.text}`]);
  });

  it.each([
    { name: "waiting", events: [], gestures: ["reply", null, null] },
    { name: "reading", events: [message(A)], gestures: ["reply", "skip", "skip"] },
    {
      name: "cut off",
      events: [message(A), { type: "outputLost" } as const],
      gestures: ["resume", "skip", "skip"],
    },
    { name: "opening", events: [press], gestures: [null, null, "discard"] },
    { name: "listening", events: [press, recordingStarted], gestures: ["keep", "send", "discard"] },
    { name: "a reply ready", events: repliedOnce, gestures: ["another", "send", "dropLast"] },
    {
      name: "typed words only",
      events: [draft(false)],
      gestures: ["reply", "send", null],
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
  it("pauses the reading and opens the microphone on a press, then keeps the recording on the next", () => {
    const opening = play([message(A), press]);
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
    const closing = play([message(A), press, recordingStarted, doublePress]);
    expect(closing.effects).toEqual(["finishRecording", "cue:captured"]);
    expect(play([transcribed], closing.state).effects).toEqual(["send"]);
  });

  it("starts another recording as soon as the one being transcribed lands", () => {
    const queued = play([message(A), press, recordingStarted, press, press, transcribed]);
    expect(queued.effects).toEqual(["startRecording"]);
    expect(queued.state.recordings).toBe(1);
  });

  it.each([
    { name: "while the microphone opens", events: [message(A), press, triplePress] },
    { name: "while recording", events: [message(A), press, recordingStarted, triplePress] },
    {
      name: "while transcribing",
      events: [message(A), press, recordingStarted, press, triplePress],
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

  it("records a new prompt on a press with nothing being read, and sends it", () => {
    const prompt = play([press, recordingStarted, press, transcribed, doublePress, sent]);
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
    { name: "a recording that would not start", events: [message(A), press] },
    { name: "a failed transcription", events: [message(A), press, recordingStarted, press] },
  ])("sounds the error and resumes reading after $name", ({ events }) => {
    expect(play([...events, { type: "recordingFailed" }]).effects).toEqual([
      "cue:error",
      `speak:${A.text}`,
    ]);
  });

  it("treats a silent recording as nothing said", () => {
    const silent = play([message(A), press, recordingStarted, press, { type: "noSpeech" }]);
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
    const ended = play([press, recordingStarted, { type: "recordingEnded" }]);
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
    const lost = play([press, recordingStarted, { type: "outputLost" }]);
    expect(lost.effects).toEqual(["finishRecording"]);
    expect(lost.status).toBe("transcribing");
  });

  it("drops another recording asked for while one was transcribing", () => {
    const lost = play([press, recordingStarted, press, press, { type: "outputLost" }, transcribed]);
    expect(lost.effects).toEqual([]);
    expect(lost.status).toBe("ready");
  });

  it("closes a microphone that was still opening", () => {
    const lost = play([message(A), press, { type: "outputLost" }]);
    expect(lost.effects).toEqual(["cancelRecording"]);
    expect(lost.status).toBe("paused");
    expect(play([recordingStarted], lost.state).effects).toEqual([]);
  });
});

describe("the lock screen's pause", () => {
  const pause: VoiceModeEvent = { type: "pause" };

  it("holds the message being read, keeps new ones waiting, and resumes from its sentence on a press", () => {
    const paused = play([message(A), progress("A#1", 30), pause, message(B)]);
    expect(paused.effects).toEqual([]);
    expect(paused.all).toEqual([`speak:${A.text}`, "stopSpeech"]);
    expect(paused.status).toBe("paused");
    expect(voiceModeGestures(paused.state)).toEqual({
      press: "resume",
      doublePress: "skip",
      triplePress: "skip",
    });

    const resumed = play([press], paused.state);
    expect(resumed.effects).toEqual(["speak:Second sentence of A. Third."]);
    expect(resumed.status).toBe("reading");
  });

  it("does nothing unless a message is being read", () => {
    expect(play([pause]).all).toEqual([]);
    expect(play([press, recordingStarted, pause]).status).toBe("listening");
    const twice = play([message(A), pause, pause]);
    expect(twice.all).toEqual([`speak:${A.text}`, "stopSpeech"]);
  });
});

describe("the Action button's intents", () => {
  const pause: VoiceModeEvent = { type: "pause" };
  const reply: VoiceModeEvent = { type: "reply" };
  const send: VoiceModeEvent = { type: "send" };
  const resume: VoiceModeEvent = { type: "resume" };
  const discard: VoiceModeEvent = { type: "discard" };

  it("starts a reply over a paused message, and reads on once it is sent", () => {
    const paused = play([message(A), progress("A#1", 30), pause]);
    const replying = play([reply], paused.state);
    expect(replying.effects).toEqual(["startRecording"]);
    expect(replying.state.suspended).toBe(false);
    const answered = play([recordingStarted, send, transcribed, message(B), sent], replying.state);
    expect(answered.all).toEqual([
      "cue:listen",
      "finishRecording",
      "cue:captured",
      "send",
      "cue:sent",
      `speak:${B.text}`,
    ]);
  });

  it("records more after a reply that is ready or still being written down, but never over a send", () => {
    const ready = play([...repliedOnce]);
    expect(play([reply], ready.state).effects).toEqual(["startRecording"]);
    const writing = play([message(A), press, recordingStarted, press]);
    expect(play([reply, transcribed], writing.state).effects).toEqual(["startRecording"]);
    const sending = play([message(A), press, recordingStarted, send]);
    expect(play([reply, transcribed], sending.state).effects).toEqual(["send"]);
    expect(play([reply], play([press]).state).all).toEqual([]);
  });

  it("sends a reply being recorded, written down or ready, and has nothing to send otherwise", () => {
    expect(play([press, recordingStarted, send]).effects).toEqual([
      "finishRecording",
      "cue:captured",
    ]);
    expect(play([press, recordingStarted, press, send, transcribed]).effects).toEqual(["send"]);
    expect(play([send], play(repliedOnce).state).effects).toEqual(["send"]);
    expect(play([send]).effects).toEqual(["cue:nothing"]);
  });

  it("picks a paused message back up, and does nothing when nothing is paused", () => {
    const paused = play([message(A), progress("A#1", 30), pause]);
    expect(play([resume], paused.state).effects).toEqual(["speak:Second sentence of A. Third."]);
    expect(play([message(A), resume]).all).toEqual([`speak:${A.text}`]);
    expect(play([press, recordingStarted, resume]).status).toBe("listening");
  });

  it("throws a recording away, takes the newest out of a ready reply, and has nothing to throw away otherwise", () => {
    expect(play([press, recordingStarted, discard]).effects).toEqual([
      "cancelRecording",
      "cue:discarded",
    ]);
    expect(play([discard], play(repliedOnce).state).effects).toEqual([
      "dropLastRecording",
      "cue:discarded",
    ]);
    expect(play([message(A), discard]).effects).toEqual(["cue:nothing"]);
  });
});

describe("gestureFor", () => {
  it("finds the gesture that does an action right now, and none for an action no gesture does", () => {
    const recording = play([press, recordingStarted]).state;
    const gestures = voiceModeGestures(recording);
    expect(gestureFor(gestures, "keep")).toBe("press");
    expect(gestureFor(gestures, "send")).toBe("doublePress");
    expect(gestureFor(gestures, "discard")).toBe("triplePress");
    expect(gestureFor(gestures, "reply")).toBeNull();
  });
});
