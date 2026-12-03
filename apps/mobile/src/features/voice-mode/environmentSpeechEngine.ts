import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { keepSpeechCues } from "@t3tools/shared/speech";

import type { SpeechEngine, SpeechEvent, SpeechUtterance } from "./speechEngine";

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

/**
 * Cuts text into the pieces an environment voices one at a time. The first is a single sentence,
 * so speech starts as soon as possible; later ones gather sentences up to a comfortable length.
 * Every piece starts at a sentence start, which is where an interrupted reading picks up again.
 */
export function splitForSpeech(text: string): ReadonlyArray<SpokenPiece> {
  const sentences: SpokenPiece[] = [];
  // A line break right after a cue is no boundary: a cue ending a piece would shape nothing.
  const boundary = /[.!?…]+["')\]]*\s+|(?<!\[[a-z ]{1,31}\][ \t]*)\n+/g;
  let start = 0;
  const push = (end: number) => {
    let from = start;
    while (from < end) {
      let to = end;
      if (to - from > PIECE_MAX_LENGTH) {
        const space = text.lastIndexOf(" ", from + PIECE_MAX_LENGTH);
        to = space > from ? space + 1 : from + PIECE_MAX_LENGTH;
      }
      if (text.slice(from, to).trim().length > 0) {
        sentences.push({ start: from, text: text.slice(from, to) });
      }
      from = to;
    }
    start = end;
  };
  for (const match of text.matchAll(boundary)) push(match.index + match[0].length);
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

/** The sound of a piece of text, as an audio file's bytes; none when nothing in it can be said. */
export type VoiceRequest = (text: string) => Promise<Uint8Array>;

export interface EnvironmentSpeechDependencies {
  readonly player: ClipPlayer;
  /** The voice that speaks when the environment cannot: the phone's own. */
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
  /** The piece the environment could not voice; the phone's voice reads on from there. */
  failedAt: number | null;
  /** Wakes the loop that asks for pieces when a clip ends. */
  wake: (() => void) | null;
}

const fallbackId = (id: string) => `${id}~phone`;

/**
 * Reads aloud in the voice of the environment a message came from: asks it for the sound a piece
 * at a time, a few pieces ahead, and plays them in order. When the environment has no voice, cannot
 * be reached, or fails part way, the phone's own voice reads the rest, so a message is never left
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
  /** What is being read: by the environment's voice, or handed to the phone's from `base` on. */
  let current: Reading | { readonly id: string; readonly base: number } | null = null;

  /**
   * The phone's voice reads on from `base`, in the voice the same agent has on the phone. It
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

  /** Ends the reading, or hands it to the phone's voice, once every clip made has played. */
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
      const sound = request(reading.pieces[index]!.text);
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
