import { appleSpeechEngine } from "./appleSpeechEngine";
import type { SpeechEngine } from "./speechEngine";

/** The engine that reads aloud. Swapping the text-to-speech model is a change to this line. */
export const speechEngine: SpeechEngine | null = appleSpeechEngine;
