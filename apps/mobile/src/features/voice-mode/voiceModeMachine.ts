import type { ScopedThreadRef } from "@t3tools/contracts";

import { sentenceStartBefore } from "@t3tools/client-runtime/read-aloud/voice";

/**
 * Voice mode as a pure state machine: what each headphone gesture means in each situation.
 * The reader works through the agent's messages and the reply is the user's answer; two presses
 * hand the floor to the reply, and the reader takes it back once the reply is sent or its box is
 * empty.
 */

export type VoiceModeCue =
  /** The microphone is open. */
  | "listen"
  /** A recording was kept. */
  | "captured"
  /** The reply went out. */
  | "sent"
  /** A recording was thrown away. */
  | "discarded"
  /** The message being read was dropped. */
  | "skipped"
  /** Something failed and nothing changed. */
  | "error"
  /** The gesture had nothing to act on. */
  | "nothing";

export interface VoiceModeMessage {
  readonly id: string;
  /** Already rewritten for speaking. */
  readonly text: string;
  /** Another agent's message, read on request: its own agent's voice reads it. */
  readonly agent?: ScopedThreadRef;
}

export type VoiceModeReader =
  | { readonly kind: "idle" }
  | {
      readonly kind: "speaking";
      readonly message: VoiceModeMessage;
      readonly utteranceId: string;
      /** Where this utterance began in the message. */
      readonly from: number;
      /** How far into the message the voice has got. */
      readonly offset: number;
      /** The first words are out: a voice made elsewhere can take a moment to arrive. */
      readonly begun: boolean;
    }
  | { readonly kind: "held"; readonly message: VoiceModeMessage; readonly offset: number };

/** What happens once the recording being transcribed lands in the reply box. */
export type AfterTranscription = "keep" | "send" | "record";

export type VoiceModeReply =
  | { readonly kind: "none" }
  /** The microphone is opening. */
  | { readonly kind: "starting" }
  | { readonly kind: "recording" }
  | { readonly kind: "transcribing"; readonly next: AfterTranscription }
  /** The reply box has words in it and the microphone is closed. */
  | { readonly kind: "ready" }
  | { readonly kind: "sending" };

export interface VoiceModeState {
  readonly reader: VoiceModeReader;
  readonly reply: VoiceModeReply;
  readonly queue: ReadonlyArray<VoiceModeMessage>;
  /** The message last read or dropped, for hearing it again. */
  readonly lastRead: VoiceModeMessage | null;
  /** Recordings kept in the reply being composed. */
  readonly recordings: number;
  readonly draftEmpty: boolean;
  /** The sound has nowhere to go: the headphones left, or a call took the audio. */
  readonly suspended: boolean;
  /** Something else in the app, such as a voice preview, took the voice: reading waits until it is done. */
  readonly interrupted: boolean;
  readonly utterances: number;
  readonly busy: VoiceModeBusy | null;
}

/**
 * A gesture whose action is still under way, such as Done while the recording is written down:
 * its button keeps showing that action, busy, until the result shows.
 */
export interface VoiceModeBusy {
  readonly gesture: VoiceModeGesture;
  readonly action: VoiceModeAction;
}

export type VoiceModeEvent =
  /** One press, of any control: the stem's play/pause, or one Action button press. */
  | { readonly type: "press" }
  /** Two presses: the stem's next track. */
  | { readonly type: "doublePress" }
  /** Three presses: the stem's previous track. Stands in for the press-and-hold iOS keeps for itself. */
  | { readonly type: "triplePress" }
  /**
   * A counted run of presses, such as the Action button's, settled once the state may have moved
   * on: it does what its gesture meant when the run began.
   */
  | {
      readonly type: "pressRun";
      readonly gesture: VoiceModeGesture;
      readonly action: VoiceModeAction | null;
    }
  | { readonly type: "message"; readonly message: VoiceModeMessage }
  /** The Read aloud button on one message: read it now, ahead of anything waiting. */
  | { readonly type: "readNow"; readonly message: VoiceModeMessage }
  /** The on-screen stop for the message being read. */
  | { readonly type: "skip" }
  | { readonly type: "speechProgress"; readonly utteranceId: string; readonly offset: number }
  | { readonly type: "speechFinished"; readonly utteranceId: string }
  /** `replaced` when another utterance took the voice. */
  | { readonly type: "speechStopped"; readonly utteranceId: string; readonly replaced: boolean }
  | { readonly type: "recordingStarted" }
  /** The recorder stopped by itself: the time limit, or the system took the microphone. */
  | { readonly type: "recordingEnded" }
  | { readonly type: "recordingFailed" }
  | { readonly type: "transcribed" }
  | { readonly type: "noSpeech" }
  | {
      readonly type: "draftChanged";
      readonly empty: boolean;
      /** Voice mode's own write, taking a recording back out, rather than anything else's. */
      readonly byVoiceMode: boolean;
    }
  | { readonly type: "sent" }
  | { readonly type: "sendFailed" }
  | { readonly type: "outputLost" }
  | { readonly type: "outputRestored" };

export type VoiceModeEffect =
  | {
      readonly type: "speak";
      readonly utteranceId: string;
      readonly text: string;
      readonly agent?: ScopedThreadRef;
    }
  | { readonly type: "stopSpeech" }
  | { readonly type: "startRecording" }
  /** Stop the microphone and transcribe what it heard into the reply box. */
  | { readonly type: "finishRecording" }
  /** Stop the microphone, or the transcription, and keep nothing of it. */
  | { readonly type: "cancelRecording" }
  /** Take the newest recording's words back out of the reply box. */
  | { readonly type: "dropLastRecording" }
  | { readonly type: "send" }
  | { readonly type: "cue"; readonly cue: VoiceModeCue };

export interface VoiceModeStep {
  readonly state: VoiceModeState;
  readonly effects: ReadonlyArray<VoiceModeEffect>;
}

export function initialVoiceModeState(
  draftEmpty: boolean,
  /** The newest message already on screen, so it can be asked for without reading it unasked. */
  lastRead: VoiceModeMessage | null = null,
): VoiceModeState {
  return {
    reader: { kind: "idle" },
    reply: { kind: "none" },
    queue: [],
    lastRead,
    recordings: 0,
    draftEmpty,
    suspended: false,
    interrupted: false,
    utterances: 0,
    busy: null,
  };
}

const cue = (name: VoiceModeCue): VoiceModeEffect => ({ type: "cue", cue: name });
const unchanged = (state: VoiceModeState): VoiceModeStep => ({ state, effects: [] });

function speak(state: VoiceModeState, message: VoiceModeMessage, from: number): VoiceModeStep {
  const utteranceId = `${message.id}#${state.utterances + 1}`;
  return {
    state: {
      ...state,
      interrupted: false,
      utterances: state.utterances + 1,
      reader: { kind: "speaking", message, utteranceId, from, offset: from, begun: false },
    },
    effects: [
      {
        type: "speak",
        utteranceId,
        text: message.text.slice(from),
        ...(message.agent && { agent: message.agent }),
      },
    ],
  };
}

/** Gives the floor back to the reader, if it is free and there is anything to say. */
function read(state: VoiceModeState): VoiceModeStep {
  if (state.reply.kind !== "none" || state.suspended || state.interrupted) {
    return unchanged(state);
  }
  if (state.reader.kind === "speaking") return unchanged(state);
  if (state.reader.kind === "held") {
    const { message, offset } = state.reader;
    return speak(state, message, sentenceStartBefore(message.text, offset));
  }
  const [next, ...queue] = state.queue;
  return next ? speak({ ...state, queue }, next, 0) : unchanged(state);
}

function andThen(
  step: VoiceModeStep,
  next: (state: VoiceModeState) => VoiceModeStep,
): VoiceModeStep {
  const following = next(step.state);
  return { state: following.state, effects: [...step.effects, ...following.effects] };
}

/** Ends the message in hand, read to the end or not. */
function dropCurrent(state: VoiceModeState): VoiceModeState {
  return state.reader.kind === "idle"
    ? state
    : { ...state, reader: { kind: "idle" }, lastRead: state.reader.message };
}

function holdReader(state: VoiceModeState): VoiceModeStep {
  if (state.reader.kind !== "speaking") return unchanged(state);
  const { message, offset } = state.reader;
  return {
    state: { ...state, reader: { kind: "held", message, offset } },
    effects: [{ type: "stopSpeech" }],
  };
}

/** Speech voice mode did not start has ended; with nothing taking over, reading picks up again. */
function otherSpeechEnded(state: VoiceModeState, replaced: boolean): VoiceModeStep {
  return state.interrupted && !replaced ? read({ ...state, interrupted: false }) : unchanged(state);
}

function skip(state: VoiceModeState): VoiceModeStep {
  const wasSpeaking = state.reader.kind === "speaking";
  return andThen(
    {
      state: dropCurrent(state),
      effects: [...(wasSpeaking ? [{ type: "stopSpeech" } as const] : []), cue("skipped")],
    },
    read,
  );
}

function startRecording(state: VoiceModeState): VoiceModeStep {
  return andThen(holdReader(state), (held) => ({
    state: { ...held, reply: { kind: "starting" } },
    effects: [{ type: "startRecording" }],
  }));
}

/**
 * The reply went out, from voice mode or any other way the box was emptied of it. Answering a
 * message finishes it, however much of it was read, so it is never picked up again unasked.
 */
function answered(state: VoiceModeState): VoiceModeStep {
  return read({ ...dropCurrent(state), reply: { kind: "none" }, recordings: 0, draftEmpty: true });
}

/** The reply is over without being sent: back to what was being read, if the box is empty. */
function settleReply(state: VoiceModeState): VoiceModeStep {
  return state.draftEmpty
    ? read({ ...state, reply: { kind: "none" }, recordings: 0 })
    : unchanged({ ...state, reply: { kind: "ready" } });
}

function send(state: VoiceModeState): VoiceModeStep {
  return { state: { ...state, reply: { kind: "sending" } }, effects: [{ type: "send" }] };
}

/** Closes the microphone and has the recording written down, then `next`. */
function closeMicrophone(state: VoiceModeState, next: AfterTranscription): VoiceModeStep {
  return {
    state: { ...state, reply: { kind: "transcribing", next } },
    effects: [{ type: "finishRecording" }, cue("captured")],
  };
}

function sendReply(state: VoiceModeState): VoiceModeStep {
  switch (state.reply.kind) {
    case "none":
    case "ready":
      return send(state);
    case "recording":
      return closeMicrophone(state, "send");
    case "transcribing":
      // Only a run begun while recording gets here: its first press already closed the microphone.
      return unchanged({ ...state, reply: { kind: "transcribing", next: "send" } });
    case "starting":
    case "sending":
      return unchanged(state);
  }
}

function discard(state: VoiceModeState): VoiceModeStep {
  switch (state.reply.kind) {
    case "none":
      return { state, effects: [cue("nothing")] };
    case "ready":
      if (state.recordings === 0) return { state, effects: [cue("nothing")] };
      // The reply box reports back as `draftChanged`, which decides whether reading resumes.
      return {
        state: { ...state, recordings: state.recordings - 1 },
        effects: [{ type: "dropLastRecording" }, cue("discarded")],
      };
    case "starting":
    case "recording":
    case "transcribing":
      return andThen(
        { state, effects: [{ type: "cancelRecording" }, cue("discarded")] },
        settleReply,
      );
    case "sending":
      return unchanged(state);
  }
}

/** Does what the press map says a gesture does right now. */
function perform(state: VoiceModeState, action: VoiceModeAction | null): VoiceModeStep {
  switch (action) {
    case null:
      // A note would sound into a microphone being opened, or over a reply going out.
      return state.reply.kind === "starting" || state.reply.kind === "sending"
        ? unchanged(state)
        : { state, effects: [cue("nothing")] };
    case "reply":
      return startRecording({ ...state, suspended: false });
    case "pause":
      // Held as if the headphones had left, so new messages wait and a press resumes.
      return state.reader.kind === "speaking"
        ? holdReader({ ...state, suspended: true })
        : unchanged({ ...state, suspended: true });
    case "resume":
      return read({ ...state, suspended: false });
    case "skip":
      return skip(state);
    case "replay":
      return state.lastRead ? speak(state, state.lastRead, 0) : unchanged(state);
    case "keep":
      return closeMicrophone(state, "keep");
    case "another":
      return state.reply.kind === "transcribing"
        ? unchanged({ ...state, reply: { kind: "transcribing", next: "record" } })
        : startRecording(state);
    case "send":
      return sendReply(state);
    case "discard":
    case "dropLast":
      return discard(state);
  }
}

/** Whether what `action` set going has yet to show its result in `state`. */
function underWay(action: VoiceModeAction, state: VoiceModeState): boolean {
  const { reply, reader } = state;
  switch (action) {
    case "reply":
    case "another":
      return (
        reply.kind === "starting" || (reply.kind === "transcribing" && reply.next === "record")
      );
    case "keep":
      return reply.kind === "transcribing" && reply.next === "keep";
    case "send":
      return reply.kind === "sending" || (reply.kind === "transcribing" && reply.next === "send");
    case "replay":
    case "resume":
    case "skip":
      return reply.kind === "none" && reader.kind === "speaking" && !reader.begun;
    case "pause":
    case "discard":
    case "dropLast":
      return false;
  }
}

/** The gesture an event presses and what it does, or null for an event that is no press. */
function pressedBy(
  state: VoiceModeState,
  event: VoiceModeEvent,
): { readonly gesture: VoiceModeGesture; readonly action: VoiceModeAction | null } | null {
  switch (event.type) {
    case "press":
    case "doublePress":
    case "triplePress":
      return { gesture: event.type, action: voiceModeGestures(state)[event.type] };
    case "pressRun":
      return { gesture: event.gesture, action: event.action };
    default:
      return null;
  }
}

/** The gesture this event pressed now busy with its action, or the one already busy while it still is. */
function nextBusy(
  before: VoiceModeState,
  event: VoiceModeEvent,
  after: VoiceModeState,
): VoiceModeBusy | null {
  const pressed = pressedBy(before, event);
  if (pressed?.action != null && underWay(pressed.action, after)) {
    return { gesture: pressed.gesture, action: pressed.action };
  }
  return before.busy !== null && underWay(before.busy.action, after) ? before.busy : null;
}

export function reduceVoiceMode(state: VoiceModeState, event: VoiceModeEvent): VoiceModeStep {
  const step = reduce(state, event);
  const busy = nextBusy(state, event, step.state);
  return busy === step.state.busy ? step : { ...step, state: { ...step.state, busy } };
}

function reduce(state: VoiceModeState, event: VoiceModeEvent): VoiceModeStep {
  switch (event.type) {
    case "press":
    case "doublePress":
    case "triplePress":
      return perform(state, voiceModeGestures(state)[event.type]);

    case "pressRun":
      return perform(state, event.action);

    case "message":
      return read({ ...state, queue: [...state.queue, event.message] });

    case "readNow": {
      if (state.reply.kind !== "none") return unchanged(state);
      const wasSpeaking = state.reader.kind === "speaking";
      return andThen(
        {
          state: { ...dropCurrent(state), suspended: false },
          effects: wasSpeaking ? [{ type: "stopSpeech" }] : [],
        },
        (free) => speak(free, event.message, 0),
      );
    }

    case "skip":
      return state.reply.kind === "none" && state.reader.kind !== "idle"
        ? skip(state)
        : unchanged(state);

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
        return otherSpeechEnded(state, false);
      }
      return read(dropCurrent(state));

    case "speechStopped": {
      if (state.reader.kind !== "speaking" || state.reader.utteranceId !== event.utteranceId) {
        return otherSpeechEnded(state, event.replaced);
      }
      const { message, offset } = state.reader;
      const held = { ...state, reader: { kind: "held", message, offset } } as const;
      return event.replaced ? unchanged({ ...held, interrupted: true }) : read(held);
    }

    case "recordingStarted":
      if (state.reply.kind !== "starting") return unchanged(state);
      return { state: { ...state, reply: { kind: "recording" } }, effects: [cue("listen")] };

    case "recordingEnded":
      if (state.reply.kind !== "recording") return unchanged(state);
      return {
        state: { ...state, reply: { kind: "transcribing", next: "keep" } },
        effects: [cue("captured")],
      };

    case "recordingFailed":
      if (
        state.reply.kind !== "starting" &&
        state.reply.kind !== "recording" &&
        state.reply.kind !== "transcribing"
      ) {
        return unchanged(state);
      }
      return andThen({ state, effects: [cue("error")] }, settleReply);

    case "transcribed": {
      if (state.reply.kind !== "transcribing") return unchanged(state);
      const kept = { ...state, recordings: state.recordings + 1, draftEmpty: false };
      if (state.reply.next === "send") return send(kept);
      if (state.reply.next === "record")
        return startRecording({ ...kept, reply: { kind: "ready" } });
      return unchanged({ ...kept, reply: { kind: "ready" } });
    }

    case "noSpeech": {
      if (state.reply.kind !== "transcribing") return unchanged(state);
      if (state.reply.next === "send" && !state.draftEmpty) return send(state);
      if (state.reply.next === "record") {
        return startRecording({ ...state, reply: { kind: "ready" } });
      }
      return andThen({ state, effects: [cue("nothing")] }, settleReply);
    }

    case "draftChanged": {
      const next = { ...state, draftEmpty: event.empty };
      if (!event.empty || state.reply.kind !== "ready") return unchanged(next);
      // Only voice mode taking its own recording back out returns to the message it cut off. The
      // box emptied any other way, such as by the message box's own Send, means that reply is dealt with.
      return event.byVoiceMode ? settleReply(next) : answered(next);
    }

    case "sent":
      if (state.reply.kind !== "sending") return unchanged(state);
      return andThen({ state, effects: [cue("sent")] }, answered);

    case "sendFailed":
      if (state.reply.kind !== "sending") return unchanged(state);
      // A send that took the words without a message to show for them, such as an approval
      // answered with them, still answered: only a box given back means nothing went out.
      if (state.draftEmpty) return andThen({ state, effects: [cue("sent")] }, answered);
      return andThen({ state, effects: [cue("error")] }, settleReply);

    case "outputLost": {
      const held = holdReader({ ...state, suspended: true });
      switch (state.reply.kind) {
        case "recording":
          return {
            state: { ...held.state, reply: { kind: "transcribing", next: "keep" } },
            effects: [...held.effects, { type: "finishRecording" }],
          };
        case "starting":
          return andThen(
            { state: held.state, effects: [...held.effects, { type: "cancelRecording" }] },
            settleReply,
          );
        case "transcribing":
          return state.reply.next === "record"
            ? { ...held, state: { ...held.state, reply: { kind: "transcribing", next: "keep" } } }
            : held;
        default:
          return held;
      }
    }

    case "outputRestored":
      return read({ ...state, suspended: false });
  }
}

export type VoiceModeStatus =
  | "waiting"
  | "reading"
  | "paused"
  | "opening"
  | "listening"
  | "transcribing"
  | "ready"
  | "sending";

/** The one word for what voice mode is doing, for the screen and the lock screen. */
export function voiceModeStatus(state: VoiceModeState): VoiceModeStatus {
  switch (state.reply.kind) {
    case "starting":
      return "opening";
    case "recording":
      return "listening";
    case "transcribing":
      return "transcribing";
    case "ready":
      return "ready";
    case "sending":
      return "sending";
    case "none":
      if (state.reader.kind === "speaking") return "reading";
      return state.suspended && (state.reader.kind === "held" || state.queue.length > 0)
        ? "paused"
        : "waiting";
  }
}

/** What a gesture does: an entry of the press map. Null has nothing to act on. */
export type VoiceModeAction =
  | "reply"
  | "keep"
  | "another"
  | "pause"
  | "resume"
  | "skip"
  | "send"
  | "discard"
  | "dropLast"
  | "replay";

export interface VoiceModeGestures {
  readonly press: VoiceModeAction | null;
  readonly doublePress: VoiceModeAction | null;
  readonly triplePress: VoiceModeAction | null;
}

/**
 * The press map: what one, two and three presses do right now, and the only one. The stem and the
 * Action button go through it in `reduceVoiceMode`; the shelf's and lock screen's buttons are
 * labelled from it. Two presses start a reply wherever one can start, so it never moves. Nothing
 * sends while a recording is written down, since its words are not in the box yet.
 */
export function voiceModeGestures(state: VoiceModeState): VoiceModeGestures {
  switch (state.reply.kind) {
    case "none": {
      const reading = state.reader.kind !== "idle";
      const resumable = state.suspended && (reading || state.queue.length > 0);
      if (reading || resumable) {
        return {
          press: resumable ? "resume" : "pause",
          doublePress: "reply",
          triplePress: reading ? "skip" : null,
        };
      }
      return {
        press: state.lastRead !== null && !state.suspended ? "replay" : null,
        doublePress: "reply",
        triplePress: state.draftEmpty ? null : "send",
      };
    }
    case "ready":
      return {
        press: "another",
        doublePress: "send",
        triplePress: state.recordings > 0 ? "dropLast" : null,
      };
    case "recording":
      return { press: "keep", doublePress: "send", triplePress: "discard" };
    case "transcribing":
      return { press: "another", doublePress: null, triplePress: "discard" };
    case "starting":
      return { press: null, doublePress: null, triplePress: "discard" };
    case "sending":
      return { press: null, doublePress: null, triplePress: null };
  }
}

export type VoiceModeGesture = keyof VoiceModeGestures;

/** The gesture that does this action right now, so a labelled control never does another. */
export function gestureFor(
  gestures: VoiceModeGestures,
  action: VoiceModeAction,
): VoiceModeGesture | null {
  if (gestures.press === action) return "press";
  if (gestures.doublePress === action) return "doublePress";
  if (gestures.triplePress === action) return "triplePress";
  return null;
}
