import { describe, expect, it } from "vite-plus/test";

import {
  autoReadStatus,
  initialAutoReadState,
  reduceAutoRead,
  type AutoReadEffect,
  type AutoReadEvent,
  type AutoReadState,
} from "./autoReadMachine";

const FIRST = { id: "m1", text: "The build passed. Two tests were slow. Shall I look?" };
const SECOND = { id: "m2", text: "Done." };

function run(events: ReadonlyArray<AutoReadEvent>, start = initialAutoReadState()) {
  let state: AutoReadState = start;
  const effects: AutoReadEffect[] = [];
  for (const event of events) {
    const step = reduceAutoRead(state, event);
    state = step.state;
    effects.push(...step.effects);
  }
  return { state, effects };
}

const spoken = (effects: ReadonlyArray<AutoReadEffect>) =>
  effects.flatMap((effect) => (effect.type === "speak" ? [effect.text] : []));

const speaking = (state: AutoReadState) =>
  state.reader.kind === "speaking" ? state.reader.utteranceId : null;

describe("reading new messages", () => {
  it("reads each message once it arrives, in order", () => {
    const first = run([
      { type: "message", message: FIRST },
      { type: "message", message: SECOND },
    ]);
    expect(spoken(first.effects)).toEqual([FIRST.text]);
    expect(first.state.queue).toEqual([SECOND]);

    const next = run(
      [{ type: "speechFinished", utteranceId: speaking(first.state)! }],
      first.state,
    );
    expect(spoken(next.effects)).toEqual([SECOND.text]);
    expect(next.state.lastRead).toEqual(FIRST);
  });

  it("never reads the message already on screen unasked, but offers it again", () => {
    const start = initialAutoReadState(FIRST);
    expect(autoReadStatus(start)).toBe("waiting");
    expect(spoken(run([{ type: "replay" }], start).effects)).toEqual([FIRST.text]);
  });
});

describe("pause and play", () => {
  it("picks a paused message up from the start of its sentence", () => {
    const reading = run([{ type: "message", message: FIRST }]);
    const id = speaking(reading.state)!;
    const paused = run(
      [
        { type: "speechProgress", utteranceId: id, offset: 25 },
        { type: "pause" },
        { type: "message", message: SECOND },
      ],
      reading.state,
    );
    expect(paused.effects).toEqual([{ type: "stopSpeech" }]);
    expect(autoReadStatus(paused.state)).toBe("paused");

    const resumed = run([{ type: "play" }], paused.state);
    expect(spoken(resumed.effects)).toEqual(["Two tests were slow. Shall I look?"]);
  });

  it("toggles: pauses while reading, plays while paused, reads the last again while waiting", () => {
    const reading = run([{ type: "message", message: FIRST }]);
    const paused = run([{ type: "toggle" }], reading.state);
    expect(autoReadStatus(paused.state)).toBe("paused");
    const playing = run([{ type: "toggle" }], paused.state);
    expect(autoReadStatus(playing.state)).toBe("reading");
    const done = run(
      [{ type: "speechFinished", utteranceId: speaking(playing.state)! }],
      playing.state,
    );
    expect(autoReadStatus(done.state)).toBe("waiting");
    expect(spoken(run([{ type: "toggle" }], done.state).effects)).toEqual([FIRST.text]);
  });
});

describe("skip and read again", () => {
  it("skips to the next waiting message", () => {
    const reading = run([
      { type: "message", message: FIRST },
      { type: "message", message: SECOND },
    ]);
    const skipped = run([{ type: "skip" }], reading.state);
    expect(skipped.effects[0]).toEqual({ type: "stopSpeech" });
    expect(spoken(skipped.effects)).toEqual([SECOND.text]);
    expect(skipped.state.lastRead).toEqual(FIRST);
  });

  it("skipping a paused message stays paused", () => {
    const paused = run([{ type: "message", message: FIRST }, { type: "pause" }]);
    const skipped = run([{ type: "skip" }], paused.state);
    expect(skipped.state.reader.kind).toBe("idle");
    expect(skipped.state.paused).toBe(true);
    expect(spoken(skipped.effects)).toEqual([]);
  });

  it("reads the message in hand again from its start", () => {
    const reading = run([{ type: "message", message: FIRST }]);
    const id = speaking(reading.state)!;
    const again = run(
      [{ type: "speechProgress", utteranceId: id, offset: 30 }, { type: "replay" }],
      reading.state,
    );
    expect(again.effects).toEqual([
      { type: "stopSpeech" },
      { type: "speak", utteranceId: "m1#2", text: FIRST.text },
    ]);
  });
});

describe("dictation", () => {
  it("holds a message during a take and carries on from the start of its sentence after", () => {
    const reading = run([
      { type: "message", message: FIRST },
      { type: "message", message: SECOND },
    ]);
    const id = speaking(reading.state)!;
    const recording = run(
      [
        { type: "speechProgress", utteranceId: id, offset: 25 },
        { type: "microphone", recording: true },
      ],
      reading.state,
    );
    expect(recording.effects).toEqual([{ type: "stopSpeech" }]);
    expect(autoReadStatus(recording.state)).toBe("recording");

    const released = run([{ type: "microphone", recording: false }], recording.state);
    expect(spoken(released.effects)).toEqual(["Two tests were slow. Shall I look?"]);
    expect(released.state.queue).toEqual([SECOND]);
  });

  it.each([
    { name: "began while paused", during: [] },
    { name: "was paused during", during: [{ type: "toggle" } as const] },
  ])("stays paused after a take that $name", ({ during }) => {
    const reading = run([{ type: "message", message: FIRST }]);
    const after = run(
      [
        ...(during.length === 0 ? [{ type: "pause" } as const] : []),
        { type: "microphone", recording: true },
        ...during,
        { type: "microphone", recording: false },
      ],
      reading.state,
    );
    expect(spoken(after.effects)).toEqual([]);
    expect(autoReadStatus(after.state)).toBe("paused");
  });

  it("reads a message that arrived during a take once it ends", () => {
    const quiet = run([
      { type: "microphone", recording: true },
      { type: "message", message: FIRST },
    ]);
    expect(spoken(quiet.effects)).toEqual([]);
    expect(autoReadStatus(quiet.state)).toBe("recording");
    const released = run([{ type: "microphone", recording: false }], quiet.state);
    expect(spoken(released.effects)).toEqual([FIRST.text]);
  });

  it("ignores Read again while recording, so it never talks over the user", () => {
    const recording = run([{ type: "microphone", recording: true }], initialAutoReadState(FIRST));
    expect(run([{ type: "replay" }], recording.state).effects).toEqual([]);
  });

  it("ends the message being read when the user sends a message of their own", () => {
    const reading = run([
      { type: "message", message: FIRST },
      { type: "message", message: SECOND },
    ]);
    const answered = run([{ type: "userMessage" }], reading.state);
    expect(answered.effects[0]).toEqual({ type: "stopSpeech" });
    expect(spoken(answered.effects)).toEqual([SECOND.text]);
    expect(answered.state.lastRead).toEqual(FIRST);
  });
});

describe("read aloud from a message", () => {
  const THIRD = { id: "m3", text: "Pushed." };

  it("moves the cursor: stops the voice, drops what waited and reads the chosen message", () => {
    const reading = run([
      { type: "message", message: FIRST },
      { type: "message", message: THIRD },
    ]);
    const moved = run(
      [
        { type: "readFrom", message: SECOND },
        { type: "message", message: THIRD },
      ],
      reading.state,
    );
    expect(moved.effects[0]).toEqual({ type: "stopSpeech" });
    expect(spoken(moved.effects)).toEqual([SECOND.text]);
    expect(moved.state.queue).toEqual([THIRD]);
  });

  it("plays even when paused, and holds for a take in progress", () => {
    const paused = run([{ type: "message", message: FIRST }, { type: "pause" }]);
    expect(spoken(run([{ type: "readFrom", message: SECOND }], paused.state).effects)).toEqual([
      SECOND.text,
    ]);

    const recording = run([{ type: "microphone", recording: true }]);
    const waiting = run([{ type: "readFrom", message: SECOND }], recording.state);
    expect(spoken(waiting.effects)).toEqual([]);
    expect(autoReadStatus(waiting.state)).toBe("recording");
  });

  it("does not queue a message twice when it finishes arriving after being chosen", () => {
    const moved = run([
      { type: "readFrom", message: FIRST },
      { type: "message", message: SECOND },
      { type: "message", message: SECOND },
      { type: "message", message: FIRST },
    ]);
    expect(moved.state.queue).toEqual([SECOND]);
  });
});
