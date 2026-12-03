import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

import type { ReadAloudSpeed } from "../../persistence/mobile-preferences";

/**
 * The voice that reads messages aloud. Everything in voice mode speaks through this interface;
 * `activeSpeechEngine.ts` is the one place that picks which engine implements it.
 */
export type SpeechEvent =
  /** The voice reached `offset`, a UTF-16 position in the text it was given. */
  | { readonly type: "progress"; readonly id: string; readonly offset: number }
  | { readonly type: "finished"; readonly id: string }
  /** `replaced` when another utterance took the voice, rather than the voice falling silent. */
  | { readonly type: "stopped"; readonly id: string; readonly replaced: boolean };

export interface SpeechUtterance {
  readonly id: string;
  readonly text: string;
  /** The environment whose own voice may read the text; null for the phone's voice alone. */
  readonly environmentId: EnvironmentId | null;
  /** The agent's thread the text belongs to, whose own voice choice reads it. */
  readonly agent: ScopedThreadRef | null;
}

export interface SpeechEngine {
  /** Starts speaking, replacing anything already being said. Resolves once speech is queued. */
  speak(utterance: SpeechUtterance): Promise<void>;
  stop(): Promise<void>;
  subscribe(listener: (event: SpeechEvent) => void): () => void;
}

/** One of the phone's own voices. */
export interface SpeechVoice {
  readonly id: string;
  readonly name: string;
  /** BCP 47, such as `en-AU`. */
  readonly language: string;
  readonly quality: "default" | "enhanced" | "premium";
}

/** AVSpeechUtterance rates; 0.5 is the system's normal pace. */
const SPEECH_RATE: Record<ReadAloudSpeed, number> = {
  slow: 0.44,
  normal: 0.5,
  fast: 0.55,
  faster: 0.6,
};

export function speechRate(speed: ReadAloudSpeed | undefined): number {
  return SPEECH_RATE[speed ?? "normal"];
}

/** The same four paces for sound made elsewhere, as a multiple of the voice's own speed. */
const CLIP_RATE: Record<ReadAloudSpeed, number> = {
  slow: 0.9,
  normal: 1,
  fast: 1.15,
  faster: 1.3,
};

export function clipRate(speed: ReadAloudSpeed | undefined): number {
  return CLIP_RATE[speed ?? "normal"];
}

/** The language messages are read in: the phone's own, region included. */
export function deviceLanguage(): string {
  return Intl.DateTimeFormat().resolvedOptions().locale;
}

const QUALITY_RANK = { premium: 2, enhanced: 1, default: 0 } as const;

/** Voices that can read `language`, best first: the exact region before the same language elsewhere. */
export function voicesForLanguage(
  voices: ReadonlyArray<SpeechVoice>,
  language: string,
): ReadonlyArray<SpeechVoice> {
  const wanted = language.toLowerCase();
  const base = wanted.split("-")[0];
  const fit = (voice: SpeechVoice) => {
    const tag = voice.language.toLowerCase();
    if (tag === wanted) return 2;
    return tag.split("-")[0] === base ? 1 : 0;
  };
  return voices
    .filter((voice) => fit(voice) > 0)
    .sort(
      (left, right) =>
        QUALITY_RANK[right.quality] - QUALITY_RANK[left.quality] ||
        fit(right) - fit(left) ||
        left.name.localeCompare(right.name),
    );
}

/**
 * The voices worth offering in settings: the phone's region's own, and any better voice of the
 * same language the user went and downloaded.
 */
export function offeredVoices(
  voices: ReadonlyArray<SpeechVoice>,
  language: string,
): ReadonlyArray<SpeechVoice> {
  const wanted = language.toLowerCase();
  return voicesForLanguage(voices, language).filter(
    (voice) => voice.quality !== "default" || voice.language.toLowerCase() === wanted,
  );
}

/**
 * The voice to use when none was chosen: a downloaded Enhanced or Premium voice when there is
 * one, otherwise null, which leaves the choice to iOS. Its own default is the plain system voice;
 * the list's other standard voices are mostly novelties.
 */
export function pickDefaultVoice(
  voices: ReadonlyArray<SpeechVoice>,
  language: string,
): SpeechVoice | null {
  const best = voicesForLanguage(voices, language)[0];
  return best && best.quality !== "default" ? best : null;
}

/** The chosen voice while it is still installed, else the best default. */
export function resolveVoice(
  voices: ReadonlyArray<SpeechVoice>,
  chosen: string | null,
  language: string,
): string | null {
  if (chosen !== null && voices.some((voice) => voice.id === chosen)) return chosen;
  return pickDefaultVoice(voices, language)?.id ?? null;
}
