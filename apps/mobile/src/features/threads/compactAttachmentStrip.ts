// Fork: the one-row box's buttons never shrink, so attachment previews take only the room
// left after the buttons and the draft's tap target, in whole tiles.
const STRIP_EDITOR_MIN_WIDTH = 24;
// A 30 pt preview tile and the 4 pt before it.
const STRIP_TILE_STEP = 34;

/**
 * How many previews and whether a "+N" tile fit beside the box's buttons, and the width the draft
 * keeps. With no room for a tile beside the draft's tap target, the "+N" tile takes it, so no
 * attachment goes unseen.
 */
export function fitCompactAttachmentStrip(input: {
  readonly rowWidth: number;
  /** Where the draft's slot starts: the width of the buttons before it. */
  readonly editorSlotX: number;
  /** The buttons after the draft; zero until they are measured. */
  readonly controlsWidth: number;
  readonly attachmentCount: number;
  readonly thumbnailLimit: number;
}): { readonly thumbnails: number; readonly hiddenCount: number; readonly editorMinWidth: number } {
  if (input.controlsWidth <= 0) {
    return { thumbnails: 0, hiddenCount: 0, editorMinWidth: STRIP_EDITOR_MIN_WIDTH };
  }
  const slots = Math.max(
    0,
    Math.floor(
      (input.rowWidth - input.editorSlotX - input.controlsWidth - STRIP_EDITOR_MIN_WIDTH) /
        STRIP_TILE_STEP,
    ),
  );
  if (input.attachmentCount <= Math.min(input.thumbnailLimit, slots)) {
    return {
      thumbnails: input.attachmentCount,
      hiddenCount: 0,
      editorMinWidth: STRIP_EDITOR_MIN_WIDTH,
    };
  }
  if (slots === 0) {
    return { thumbnails: 0, hiddenCount: input.attachmentCount, editorMinWidth: 0 };
  }
  const thumbnails = Math.min(input.thumbnailLimit, slots - 1);
  return {
    thumbnails,
    hiddenCount: input.attachmentCount - thumbnails,
    editorMinWidth: STRIP_EDITOR_MIN_WIDTH,
  };
}
