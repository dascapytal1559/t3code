import type { ViewInstance } from "react-native";

import type { TextSelectionReading } from "../lib/heldSelection";

/** Fork: only iOS reports where a selection sits; elsewhere a cited passage is not kept marked. */
export function holdTextSelection(_anchor: ViewInstance | null): Promise<TextSelectionReading> {
  return Promise.resolve({ held: null, context: null });
}
