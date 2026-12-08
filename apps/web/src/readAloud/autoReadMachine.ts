import { sentenceStartBefore } from "@t3tools/client-runtime/read-aloud/voice";

/**
 * Read aloud mode on the desktop as a pure state machine: from a cursor in the thread it reads the
 * agent's messages in order, holds while the user dictates (OpenSuperWhisper or T3's own
 * microphone), and carries on by itself once the take ends.
 */

export interface AutoReadMessage {
  readonly id: string;
  /** Already rewritten for speaking. */
  readonly text: string;
}

export type AutoReadReader =
  | { readonly kind: "idle" }
  | {
      readonly kind: "speaking";
      readonly message: AutoReadMessage;
      readonly utteranceId: string;
      /** Where this utterance began in the message. */
      readonly from: number;
      /** How far into the message the voice has got. */
      readonly offset: number;
      /** The first words are out: a voice made elsewhere can take a moment to arrive. */
      readonly begun: boolean;
    }
  | { readonly kind: "held"; readonly message: AutoReadMessage; readonly offset: number };

export interface AutoReadState {
  readonly reader: AutoReadReader;
  readonly queue: ReadonlyArray<AutoReadMessage>;
  /** The message last read or dropped, for hearing it again. */
  readonly lastRead: AutoReadMessage | null;
  /** Pause was pressed: nothing is read until Play. */
  readonly paused: boolean;
  /** The user is dictating. */
  readonly recording: boolean;
  readonly utterances: number;
}

export type AutoReadEvent =
  | { readonly type: "message"; readonly message: AutoReadMessage }
  | { readonly type: "pause" }
  | { readonly type: "play" }
  /** One control for both, such as a media key or an AirPods press: also reads the last message again when there is nothing else. */
  | { readonly type: "toggle" }
  | { readonly type: "skip" }
  /** Read the message in hand from its start, or else the last one. */
  | { readonly type: "replay" }
  | { readonly type: "microphone"; readonly recording: boolean }
  /** The user's own message reached the agent's thread: it ends the message being read. */
  | { readonly type: "userMessage" }
  /** Read aloud on a message: the cursor moves to it, stopping the voice; later ones follow as messages. */
  | { readonly type: "readFrom"; readonly message: AutoReadMessage }
  | { readonly type: "speechProgress"; readonly utteranceId: string; readonly offset: number }
  | { readonly type: "speechFinished"; readonly utteranceId: string }
  | { readonly type: "speechStopped"; readonly utteranceId: string };

export type AutoReadEffect =
  | { readonly type: "speak"; readonly utteranceId: string; readonly text: string }
  | { readonly type: "stopSpeech" };

export interface AutoReadStep {
  readonly state: AutoReadState;
  readonly effects: ReadonlyArray<AutoReadEffect>;
}

export function initialAutoReadState(
  /** The newest message already on screen: offered for reading again, never read unasked. */
  lastRead: AutoReadMessage | null = null,
  recording = false,
): AutoReadState {
  return {
    reader: { kind: "idle" },
    queue: [],
    lastRead,
    paused: false,
    recording,
    utterances: 0,
  };
}

const unchanged = (state: AutoReadState): AutoReadStep => ({ state, effects: [] });

function andThen(step: AutoReadStep, next: (state: AutoReadState) => AutoReadStep): AutoReadStep {
  const following = next(step.state);
  return { state: following.state, effects: [...step.effects, ...following.effects] };
}

function speak(state: AutoReadState, message: AutoReadMessage, from: number): AutoReadStep {
  const utteranceId = `${message.id}#${state.utterances + 1}`;
  return {
    state: {
      ...state,
      utterances: state.utterances + 1,
      reader: { kind: "speaking", message, utteranceId, from, offset: from, begun: false },
    },
    effects: [{ type: "speak", utteranceId, text: message.text.slice(from) }],
  };
}

/** Reads on, if nothing holds the voice back and there is anything to say. */
function read(state: AutoReadState): AutoReadStep {
  if (state.paused || state.recording || state.reader.kind === "speaking") {
    return unchanged(state);
  }
  if (state.reader.kind === "held") {
    const { message, offset } = state.reader;
    return speak(state, message, sentenceStartBefore(message.text, offset));
  }
  const [next, ...queue] = state.queue;
  return next ? speak({ ...state, queue }, next, 0) : unchanged(state);
}

function hold(state: AutoReadState): AutoReadStep {
  if (state.reader.kind !== "speaking") return unchanged(state);
  const { message, offset } = state.reader;
  return {
    state: { ...state, reader: { kind: "held", message, offset } },
    effects: [{ type: "stopSpeech" }],
  };
}

/** Ends the message in hand, read to the end or not. */
function dropCurrent(state: AutoReadState): AutoReadStep {
  if (state.reader.kind === "idle") return unchanged(state);
  return {
    state: { ...state, reader: { kind: "idle" }, lastRead: state.reader.message },
    effects: state.reader.kind === "speaking" ? [{ type: "stopSpeech" }] : [],
  };
}

function play(state: AutoReadState): AutoReadStep {
  return read({ ...state, paused: false });
}

function replay(state: AutoReadState): AutoReadStep {
  if (state.recording) return unchanged(state);
  const message = state.reader.kind === "idle" ? state.lastRead : state.reader.message;
  if (message === null) return unchanged(state);
  const free: AutoReadState = { ...state, paused: false };
  return andThen(
    {
      state: { ...free, reader: { kind: "idle" } },
      effects: state.reader.kind === "speaking" ? [{ type: "stopSpeech" }] : [],
    },
    (idle) => speak(idle, message, 0),
  );
}

export function reduceAutoRead(state: AutoReadState, event: AutoReadEvent): AutoReadStep {
  switch (event.type) {
    case "message": {
      // A message Read aloud already queued can also finish arriving afterwards.
      const known =
        state.queue.some((message) => message.id === event.message.id) ||
        (state.reader.kind !== "idle" && state.reader.message.id === event.message.id);
      return known ? unchanged(state) : read({ ...state, queue: [...state.queue, event.message] });
    }

    case "pause":
      return hold({ ...state, paused: true });

    case "play":
      return play(state);

    case "toggle":
      if (state.reader.kind === "speaking") return hold({ ...state, paused: true });
      if (autoReadResumable(state)) return play(state);
      // During a take the voice already holds: a press, like Pause, keeps it held afterwards.
      if (state.recording && (state.reader.kind === "held" || state.queue.length > 0)) {
        return unchanged({ ...state, paused: true });
      }
      return replay(state);

    case "skip":
      return andThen(dropCurrent(state), read);

    case "replay":
      return replay(state);

    case "microphone":
      if (event.recording === state.recording) return unchanged(state);
      // Once the take ends, reading carries on from the start of the sentence it cut off.
      return event.recording
        ? hold({ ...state, recording: true })
        : read({ ...state, recording: false });

    case "userMessage":
      return andThen(dropCurrent(state), read);

    case "readFrom":
      return andThen(
        {
          state: { ...state, reader: { kind: "idle" }, queue: [event.message], paused: false },
          effects: state.reader.kind === "speaking" ? [{ type: "stopSpeech" }] : [],
        },
        read,
      );

    case "speechProgress":
      if (state.reader.kind !== "speaking" || state.reader.utteranceId !== event.utteranceId) {
        return unchanged(state);
      }
      return unchanged({
        ...state,
        reader: { ...state.reader, offset: state.reader.from + event.offset, begun: true },
      });

    case "speechFinished":
      if (state.reader.kind !== "speaking" || state.reader.utteranceId !== event.utteranceId) {
        return unchanged(state);
      }
      return read({ ...state, reader: { kind: "idle" }, lastRead: state.reader.message });

    case "speechStopped": {
      // Only a voice that fell silent by itself reaches here: a stop asked for holds first.
      if (state.reader.kind !== "speaking" || state.reader.utteranceId !== event.utteranceId) {
        return unchanged(state);
      }
      const { message, offset } = state.reader;
      return unchanged({ ...state, reader: { kind: "held", message, offset }, paused: true });
    }
  }
}

/** Something is held or waiting, and Play would read it. */
export function autoReadResumable(state: AutoReadState): boolean {
  return state.paused && (state.reader.kind === "held" || state.queue.length > 0);
}

export type AutoReadStatus =
  /** Nothing to read: listening for the agent's next message. */
  | "waiting"
  | "reading"
  | "paused"
  /** The user is dictating: reading holds until the take ends. */
  | "recording";

/** The one word for what auto read is doing. */
export function autoReadStatus(state: AutoReadState): AutoReadStatus {
  if (state.reader.kind === "speaking") return "reading";
  const pending = state.reader.kind === "held" || state.queue.length > 0;
  if (state.recording && pending) return "recording";
  if (state.paused && pending) return "paused";
  return "waiting";
}
