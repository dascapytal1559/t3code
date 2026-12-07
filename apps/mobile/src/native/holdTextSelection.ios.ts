import { requireOptionalNativeModule } from "expo";
import { findNodeHandle, type ViewInstance } from "react-native";

import { holdSelection, type SelectionRect, type TextSelectionReading } from "../lib/heldSelection";

const NativeControls = requireOptionalNativeModule<{
  // Absent in a binary built before this function existed.
  readonly readTextSelection?: (viewTag: number) => Promise<{
    readonly width: number;
    readonly height: number;
    readonly rects: ReadonlyArray<SelectionRect>;
    // Absent in a binary built before a file's passages could be cited.
    readonly before?: string;
    readonly after?: string;
  } | null>;
}>("T3NativeControls");

/**
 * Fork: the text selected under `anchor`: where it sits, to keep it marked once its text view
 * lets it go, and the text around it. Both null when nothing is selected or it cannot be read;
 * a quote is still cited then, only not marked.
 */
export async function holdTextSelection(
  anchor: ViewInstance | null,
): Promise<TextSelectionReading> {
  const tag = anchor === null ? null : findNodeHandle(anchor);
  const read = NativeControls?.readTextSelection;
  if (tag == null || !read) return { held: null, context: null };
  const selection = await read(tag).catch(() => null);
  if (!selection) return { held: null, context: null };
  return {
    held: holdSelection(selection.rects, selection),
    context:
      selection.before === undefined || selection.after === undefined
        ? null
        : { before: selection.before, after: selection.after },
  };
}
