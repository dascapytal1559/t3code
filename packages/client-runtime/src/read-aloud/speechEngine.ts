import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

/**
 * The voice that reads messages aloud. Each client has one place that picks which engine
 * implements it: the phone's `activeSpeechEngine.ts`, the desktop's `autoReadSpeech.ts`.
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
  /** The environment whose own voice may read the text; null for the device's voice alone. */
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
