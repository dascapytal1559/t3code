import { describe, expect, it } from "vite-plus/test";

import { fitCompactAttachmentStrip } from "./compactAttachmentStrip";

// The one-row box on an iPhone 17 (366 pt) and the narrowest iPhone (339 pt): headphones and the
// mic before the draft (88 pt); +, context, model and send after it (152 pt), or 219 pt with the
// compact control showing.
const iphone17 = { rowWidth: 366, editorSlotX: 88, thumbnailLimit: 1 } as const;
const narrowest = { rowWidth: 339, editorSlotX: 88, thumbnailLimit: 1 } as const;

describe("fitCompactAttachmentStrip", () => {
  it("shows the preview and a count tile when the buttons leave room", () => {
    expect(
      fitCompactAttachmentStrip({ ...iphone17, controlsWidth: 152, attachmentCount: 3 }),
    ).toEqual({ thumbnails: 1, hiddenCount: 2, editorMinWidth: 24 });
    expect(
      fitCompactAttachmentStrip({ ...iphone17, controlsWidth: 152, attachmentCount: 1 }),
    ).toEqual({ thumbnails: 1, hiddenCount: 0, editorMinWidth: 24 });
  });

  it("drops whole previews, never the buttons, when the compact control crowds the row", () => {
    expect(
      fitCompactAttachmentStrip({ ...iphone17, controlsWidth: 219, attachmentCount: 3 }),
    ).toEqual({ thumbnails: 0, hiddenCount: 3, editorMinWidth: 24 });
  });

  it("still counts the attachments when no tile fits beside the draft, giving the count its room", () => {
    for (const attachmentCount of [1, 3]) {
      expect(
        fitCompactAttachmentStrip({ ...narrowest, controlsWidth: 219, attachmentCount }),
      ).toEqual({ thumbnails: 0, hiddenCount: attachmentCount, editorMinWidth: 0 });
    }
  });

  it("never lets the previews take the draft's tap target", () => {
    const fit = fitCompactAttachmentStrip({ ...iphone17, controlsWidth: 152, attachmentCount: 5 });
    const tiles = fit.thumbnails + (fit.hiddenCount > 0 ? 1 : 0);
    expect(iphone17.rowWidth - iphone17.editorSlotX - 152 - tiles * 34).toBeGreaterThanOrEqual(24);
  });

  it("shows nothing until the buttons are measured", () => {
    expect(
      fitCompactAttachmentStrip({ ...iphone17, controlsWidth: 0, attachmentCount: 2 }),
    ).toEqual({ thumbnails: 0, hiddenCount: 0, editorMinWidth: 24 });
  });

  it("keeps the wide-row limit of three previews", () => {
    expect(
      fitCompactAttachmentStrip({
        rowWidth: 700,
        editorSlotX: 44,
        controlsWidth: 200,
        thumbnailLimit: 3,
        attachmentCount: 5,
      }),
    ).toEqual({ thumbnails: 3, hiddenCount: 2, editorMinWidth: 24 });
  });
});
