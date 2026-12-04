import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { describe, expect, it, vi } from "vite-plus/test";

import { type BoardSnapshot, createBoardSaver, restoreClearedElements } from "./boardStorage";

// The saver only reads id, version and isDeleted, so fixtures carry just those.
function element(id: string, version: number, isDeleted = false) {
  return { id, version, isDeleted, type: "rectangle" } as unknown as ExcalidrawElement;
}

const viewport = { scrollX: 0, scrollY: 0, zoom: { value: 1 } } as const;

describe("createBoardSaver", () => {
  it("saves only edits after the loaded board, and flushes the last reported scene", () => {
    const save = vi.fn<(snapshot: BoardSnapshot) => void>();
    const saver = createBoardSaver(save, 60_000);

    saver.change([element("loaded", 1)], viewport, {});
    saver.flush();
    expect(save).not.toHaveBeenCalled();

    saver.change([element("loaded", 1), element("arrow", 3)], viewport, {});
    // Unmount flushes after Excalidraw has emptied its scene; nothing reported that empty scene.
    saver.flush();
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].elements.map(({ id }) => id)).toEqual(["loaded", "arrow"]);

    saver.change([element("loaded", 1), element("arrow", 3)], viewport, {});
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("restoreClearedElements", () => {
  it("puts cleared elements beneath later drawing without duplicating ones already back", () => {
    const restored = restoreClearedElements(
      [element("back-by-cmd-z", 5), element("erased-since", 2, true), element("drawn-after", 1)],
      [element("back-by-cmd-z", 4), element("erased-since", 1), element("lost", 1)],
    );
    expect(restored.map(({ id, version, isDeleted }) => [id, version, isDeleted])).toEqual([
      ["erased-since", 1, false],
      ["lost", 1, false],
      ["back-by-cmd-z", 5, false],
      ["drawn-after", 1, false],
    ]);
  });
});
