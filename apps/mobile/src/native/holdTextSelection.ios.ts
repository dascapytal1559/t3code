import { requireOptionalNativeModule } from "expo";
import { findNodeHandle, type ViewInstance } from "react-native";

import { holdSelection, type HeldSelection, type SelectionRect } from "../lib/heldSelection";

const NativeControls = requireOptionalNativeModule<{
  // Absent in a binary built before this function existed.
  readonly readTextSelection?: (viewTag: number) => Promise<{
    readonly width: number;
    readonly height: number;
    readonly rects: ReadonlyArray<SelectionRect>;
  } | null>;
}>("T3NativeControls");

/**
 * Fork: the text selected under `anchor`, to keep it marked once its text view lets it go. Null
 * when nothing is selected or it cannot be read; a quote is still cited then, only not marked.
 */
export async function holdTextSelection(
  anchor: ViewInstance | null,
): Promise<HeldSelection | null> {
  const tag = anchor === null ? null : findNodeHandle(anchor);
  const read = NativeControls?.readTextSelection;
  if (tag == null || !read) return null;
  const selection = await read(tag).catch(() => null);
  return selection ? holdSelection(selection.rects, selection) : null;
}
