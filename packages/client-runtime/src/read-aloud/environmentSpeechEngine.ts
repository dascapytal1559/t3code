// @effect-diagnostics globalTimers:off - Reading aloud runs in web and native clients, outside an Effect runtime.
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { keepSpeechCues } from "@t3tools/shared/speech";

import type { SpeechEngine, SpeechEvent, SpeechUtterance } from "./speechEngine.ts";
import { untilAborted } from "./untilAborted.ts";
import type { ChosenVoice } from "./voices.ts";

/** A stretch of an utterance voiced in one request, with where it starts in the utterance. */
export interface SpokenPiece {
  readonly start: number;
  readonly text: string;
}

/** Long enough for natural phrasing across sentences, short enough that each piece arrives fast. */
const PIECE_TARGET_LENGTH = 240;
/** A run with no sentence end, such as a long list read as one line, is cut at a space past this. */
const PIECE_MAX_LENGTH = 600;
/** Clips held ready behind the one playing: enough to never wait, without voicing a reply nobody hears out. */
const CLIPS_AHEAD = 3;

/** A whole run of sentence-ending punctuation, or a line break. */
const BOUNDARY = /(?<![.!?…])[.!?…]+["')\]]*\s+|\n+/g;
const CUE_AT_END = /\[[a-z][a-z ]{0,30}\][ \t]*$/;
const ELLIPSIS_AT_END = /(?:…|\.{3})["')\]]*\s+$/;

/**
 * Cuts text into the pieces an environment voices one at a time. The first is a single sentence,
 * so speech starts as soon as possible; later ones gather sentences up to a comfortable length.
 * Every piece starts at a sentence start, which is where an interrupted reading picks up again.
 * Each piece is voiced alone, so none ends on a cue, which would then shape nothing.
 */
export function splitForSpeech(text: string): ReadonlyArray<SpokenPiece> {
  const sentences: SpokenPiece[] = [];
  const cueBefore = (end: number) => CUE_AT_END.test(text.slice(Math.max(0, end - 64), end));
  let start = 0;
  const push = (end: number) => {
    let from = start;
    while (from < end) {
      let to = end;
      if (to - from > PIECE_MAX_LENGTH) {
        let space = text.lastIndexOf(" ", from + PIECE_MAX_LENGTH);
        while (space > from && cueBefore(space + 1)) space = text.lastIndexOf(" ", space - 1);
        to = space > from ? space + 1 : from + PIECE_MAX_LENGTH;
      }
      if (text.slice(from, to).trim().length > 0) {
        sentences.push({ start: from, text: text.slice(from, to) });
      }
      from = to;
    }
    start = end;
  };
  for (const match of text.matchAll(BOUNDARY)) {
    const end = match.index + match[0].length;
    if (cueBefore(match.index)) continue;
    // "Well... the build failed" pauses inside one sentence rather than ending it.
    if (ELLIPSIS_AT_END.test(match[0]) && /^[a-z]/.test(text.slice(end, end + 1))) continue;
    push(end);
  }
  push(text.length);

  const pieces: SpokenPiece[] = [];
  for (const sentence of sentences) {
    const last = pieces.at(-1);
    if (
      last &&
      pieces.length > 1 &&
      last.text.length + sentence.text.length <= PIECE_TARGET_LENGTH &&
      !last.text.includes("\n")
    ) {
      pieces[pieces.length - 1] = { start: last.start, text: last.text + sentence.text };
    } else {
      pieces.push(sentence);
    }
  }
  return pieces;
}

export interface ClipPlayer {
  /** Queues an audio file's bytes behind the clips already queued. */
  enqueue(id: string, data: Uint8Array, rate: number): Promise<void>;
  /** Silences the clip playing and drops the ones queued. */
  stop(): Promise<void>;
  subscribe(
    listener: (event: {
      readonly type: "start" | "finish" | "cancel" | "error";
      readonly id: string;
    }) => void,
  ): () => void;
}

/**
 * The sound of a piece of text, as an audio file's bytes; none when nothing in it can be said.
 * `signal` aborts when the reading no longer wants it.
 */
export type VoiceRequest = (text: string, signal: AbortSignal) => Promise<Uint8Array>;

/** How long a piece may take to come back before the device's voice reads on. */
const PIECE_TIMEOUT_MS = 10_000;
/**
 * A voice made locally may first load its model again, which took about ten seconds on a Mac
 * after ten idle minutes. It then made speech in about a third of its length; this allows for a
 * busy computer taking several times that, within the request's own minute.
 */
const LOCAL_PIECE_TIMEOUT_MS = 20_000;
const LOCAL_PIECE_MS_PER_CHARACTER = 50;

/**
 * Asks for the pieces of one reading in the voice `choose` picks, giving up on a piece that takes
 * too long so the device's voice reads on. A voice made locally makes one piece at a time, so a
 * piece waits for the one before it, then gets time for its own length.
 */
export function timedVoiceRequest(
  choose: (signal: AbortSignal) => Promise<ChosenVoice>,
  say: (text: string, voiceId: string | undefined, signal: AbortSignal) => Promise<Uint8Array>,
): VoiceRequest {
  let before: Promise<unknown> = Promise.resolve();
  return (text, signal) => {
    const ahead = before;
    const sound = (async () => {
      const abort = new AbortController();
      const unwanted = () => abort.abort(signal.reason);
      if (signal.aborted) unwanted();
      signal.addEventListener("abort", unwanted, { once: true });
      const giveUpAfter = (ms: number) =>
        setTimeout(() => abort.abort(new Error("The environment's voice took too long.")), ms);
      let timer = giveUpAfter(PIECE_TIMEOUT_MS);
      try {
        const chosen = await untilAborted(choose(abort.signal), abort.signal);
        if (chosen.reads?.madeLocally) {
          clearTimeout(timer);
          await untilAborted(ahead, abort.signal);
          timer = giveUpAfter(LOCAL_PIECE_TIMEOUT_MS + LOCAL_PIECE_MS_PER_CHARACTER * text.length);
        }
        return await untilAborted(say(text, chosen.id, abort.signal), abort.signal);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", unwanted);
      }
    })();
    before = sound.catch(() => {});
    return sound;
  };
}

export interface EnvironmentSpeechDependencies {
  readonly player: ClipPlayer;
  /** The voice that speaks when the environment cannot: the device's own. */
  readonly fallback: SpeechEngine;
  /**
   * How to ask an environment for the voice its agent reads in, or null when it has none to offer
   * right now.
   */
  readonly request: (speaker: {
    readonly environmentId: EnvironmentId;
    readonly agent: ScopedThreadRef | null;
  }) => VoiceRequest | null;
  /** How fast clips play, as a multiple of their own speed. */
  readonly rate: () => number;
}

interface Reading {
  readonly utterance: SpeechUtterance;
  readonly id: string;
  readonly pieces: ReadonlyArray<SpokenPiece>;
  /** Clips handed to the player and not yet ended, by clip id, with the piece each one voices. */
  readonly queued: Map<string, number>;
  /** False once every piece has been asked for, or asking was given up. */
  asking: boolean;
  /** The piece the environment could not voice; the device's voice reads on from there. */
  failedAt: number | null;
  /** Wakes the loop that asks for pieces when a clip ends. */
  wake: (() => void) | null;
  /** Aborts the pieces asked for and not yet back, once the reading no longer wants them. */
  readonly unwanted: AbortController;
}

const fallbackId = (id: string) => `${id}~phone`;

/**
 * Reads aloud in the voice of the environment a message came from: asks it for the sound a piece
 * at a time, a few pieces ahead, and plays them in order. When the environment has no voice, cannot
 * be reached, or fails part way, the device's own voice reads the rest, so a message is never left
 * unread.
 */
export function createEnvironmentSpeechEngine(
  dependencies: EnvironmentSpeechDependencies,
): SpeechEngine {
  const { player, fallback } = dependencies;
  const listeners = new Set<(event: SpeechEvent) => void>();
  const emit = (event: SpeechEvent) => {
    for (const listener of listeners) listener(event);
  };
  /** What is being read: by the environment's voice, or handed to the device's from `base` on. */
  let current: Reading | { readonly id: string; readonly base: number } | null = null;

  /**
   * The device's voice reads on from `base`, in the voice the same agent has on the device. It
   * performs no cues, so none reach it.
   */
  const handToPhone = async (utterance: SpeechUtterance, base: number) => {
    const { id, text } = utterance;
    current = { id, base };
    try {
      await fallback.speak({
        ...utterance,
        id: fallbackId(id),
        text: keepSpeechCues(text.slice(base)),
      });
    } catch {
      if (current?.id !== id) return;
      current = null;
      emit({ type: "finished", id });
    }
  };

  /** Ends the reading, or hands it to the device's voice, once every clip made has played. */
  const settle = (reading: Reading) => {
    if (current !== reading || reading.asking || reading.queued.size > 0) return;
    if (reading.failedAt !== null) {
      void handToPhone(reading.utterance, reading.pieces[reading.failedAt]!.start);
      return;
    }
    current = null;
    // Lets go of the audio a single reading took.
    void player.stop().catch(() => {});
    emit({ type: "finished", id: reading.id });
  };

  const ask = async (reading: Reading, request: VoiceRequest) => {
    const sounds = new Map<number, Promise<Uint8Array>>();
    const want = (index: number) => {
      if (index >= reading.pieces.length || sounds.has(index)) return;
      const sound = request(reading.pieces[index]!.text, reading.unwanted.signal);
      // Awaited in order below; a rejection must not surface before its turn.
      sound.catch(() => {});
      sounds.set(index, sound);
    };
    for (let index = 0; index < reading.pieces.length; index += 1) {
      // oxlint-disable-next-line no-unmodified-loop-condition -- both change in the player's and stop's callbacks while this waits
      while (current === reading && reading.queued.size > CLIPS_AHEAD) {
        await new Promise<void>((resolve) => {
          reading.wake = resolve;
        });
      }
      if (current !== reading) return;
      want(index);
      want(index + 1);
      try {
        const sound = await sounds.get(index)!;
        sounds.delete(index);
        if (current !== reading) return;
        if (sound.byteLength === 0) continue;
        const clipId = `${reading.id}/${index}`;
        reading.queued.set(clipId, index);
        await player.enqueue(clipId, sound, dependencies.rate()).catch((error: unknown) => {
          reading.queued.delete(clipId);
          throw error;
        });
      } catch {
        if (current !== reading) return;
        reading.failedAt = index;
        reading.unwanted.abort();
        break;
      }
    }
    reading.asking = false;
    settle(reading);
  };

  player.subscribe((event) => {
    if (current === null || !("queued" in current)) return;
    const reading = current;
    const index = reading.queued.get(event.id);
    if (index === undefined) return;
    if (event.type === "start") {
      emit({ type: "progress", id: reading.id, offset: reading.pieces[index]!.start });
      return;
    }
    if (event.type === "cancel") return;
    reading.queued.delete(event.id);
    reading.wake?.();
    reading.wake = null;
    settle(reading);
  });

  fallback.subscribe((event) => {
    if (current === null || "queued" in current || event.id !== fallbackId(current.id)) return;
    const { id, base } = current;
    if (event.type === "progress") {
      emit({ type: "progress", id, offset: base + event.offset });
      return;
    }
    current = null;
    emit(event.type === "stopped" ? { ...event, id } : { type: event.type, id });
  });

  const stop = async (replaced: boolean) => {
    const stopped = current;
    current = null;
    if (stopped === null) return;
    if ("queued" in stopped) {
      stopped.unwanted.abort();
      stopped.wake?.();
      await player.stop().catch(() => {});
    } else {
      await fallback.stop().catch(() => {});
    }
    emit({ type: "stopped", id: stopped.id, replaced });
  };

  return {
    speak: async (utterance) => {
      await stop(true);
      const { id, text, environmentId, agent } = utterance;
      const request =
        environmentId === null ? null : dependencies.request({ environmentId, agent });
      if (request === null) return handToPhone(utterance, 0);
      const reading: Reading = {
        utterance,
        id,
        pieces: splitForSpeech(text),
        queued: new Map(),
        asking: true,
        failedAt: null,
        wake: null,
        unwanted: new AbortController(),
      };
      current = reading;
      void ask(reading, request);
    },
    stop: () => stop(false),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
