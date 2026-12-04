import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { DraftId } from "../../composerDraftStore";
import { isEditableFocused } from "../../lib/editableFocus";
import { pasteTextToFocusComposer, shouldTypeToFocusComposer } from "../chat/composerFocusRedirect";
import { toastManager } from "../ui/toast";
import { BoardPanel } from "./BoardPanel";
import { clearBoard, loadBoard } from "./boardStorage";

function paste(target: HTMLElement, data: File | string) {
  const clipboardData = new DataTransfer();
  if (typeof data === "string") clipboardData.setData("text/plain", data);
  else clipboardData.items.add(data);
  const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

async function renderBoard() {
  const screen = await render(
    <div style={{ display: "flex", width: 600, height: 600 }}>
      <BoardPanel composerDraftTarget={null} />
    </div>,
  );
  await expect.element(screen.getByRole("button", { name: "Copy board" })).toBeEnabled();
  const canvas = screen.container.querySelector<HTMLElement>(".excalidraw-container");
  if (!canvas) throw new Error("Board missing.");
  return { screen, canvas };
}

async function drawThenClear(toast: { mock: { calls: Array<Array<unknown>> } }) {
  await clearBoard();
  const board = await renderBoard();
  board.canvas.focus();
  paste(board.canvas, await screenshot());
  await expect.poll(async () => (await loadBoard())?.elements.length).toBe(1);
  await board.screen.getByRole("button", { name: "Clear board" }).click();
  await expect.poll(async () => (await loadBoard())?.elements.length).toBe(0);
  const offer = toast.mock.calls
    .map(([options]) => options as { title?: string; actionProps?: { onClick?: () => void } })
    .findLast(({ title }) => title === "Cleared the board");
  const undo = offer?.actionProps?.onClick;
  if (!undo) throw new Error("No Undo offered after clearing.");
  return { ...board, undo };
}

async function screenshot() {
  const canvas = new OffscreenCanvas(40, 20);
  canvas.getContext("2d")?.fillRect(0, 0, 40, 20);
  return new File([await canvas.convertToBlob({ type: "image/png" })], "shot.png", {
    type: "image/png",
  });
}

describe("BoardPanel", () => {
  it("keeps canvas keys and pastes apart from the chat beside it", async () => {
    await using screen = await render(
      <div style={{ display: "flex", width: 900, height: 600 }}>
        <textarea aria-label="Composer" />
        <div
          data-workspace-area="panel"
          style={{ display: "flex", flexDirection: "column", width: 420 }}
        >
          <BoardPanel composerDraftTarget={DraftId.make("board-test-draft")} />
        </div>
      </div>,
    );
    await expect.element(screen.getByRole("button", { name: "Copy board" })).toBeEnabled();
    const canvas = screen.container.querySelector<HTMLElement>(".excalidraw-container");
    const composer = screen.container.querySelector("textarea");
    if (!canvas || !composer) throw new Error("Board or composer missing.");

    canvas.focus();
    expect(isEditableFocused()).toBe(true);
    const toolKey = new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true });
    canvas.dispatchEvent(toolKey);
    expect(shouldTypeToFocusComposer(toolKey)).toBe(false);
    expect(pasteTextToFocusComposer(paste(canvas, "label"))).toBeNull();
    expect(paste(canvas, await screenshot()).defaultPrevented).toBe(true);

    composer.focus();
    expect(paste(composer, await screenshot()).defaultPrevented).toBe(false);
  });

  it("clears at once and Cmd+Z brings the drawing back", async () => {
    using toast = vi.spyOn(toastManager, "add");
    {
      const { screen } = await drawThenClear(toast);
      await using _ = screen;
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
    }
    await expect.poll(async () => (await loadBoard())?.elements.length).toBe(1);
  });

  it("Undo after clearing restores the drawing on the open board", async () => {
    using toast = vi.spyOn(toastManager, "add");
    const { screen, undo } = await drawThenClear(toast);
    await using _ = screen;
    undo();
    // The pasted image was selected before the clear, and the editor shows it selected again.
    await expect.element(screen.getByRole("button", { name: "Copy selection" })).toBeEnabled();
    await expect.poll(async () => (await loadBoard())?.elements.length).toBe(1);
  });

  it("Undo after clearing and closing the panel restores the saved board", async () => {
    using toast = vi.spyOn(toastManager, "add");
    const { screen, undo } = await drawThenClear(toast);
    await screen[Symbol.asyncDispose]();
    undo();
    await expect.poll(async () => (await loadBoard())?.elements.length).toBe(1);
    expect(Object.keys((await loadBoard())?.files ?? {})).toHaveLength(1);
  });

  it("Undo after the panel reopens lands on the reopened board", async () => {
    using toast = vi.spyOn(toastManager, "add");
    const first = await drawThenClear(toast);
    await first.screen[Symbol.asyncDispose]();
    const { screen } = await renderBoard();
    await using _ = screen;
    first.undo();
    await expect.poll(async () => (await loadBoard())?.elements.length).toBe(1);
    // Clearing again offers another Undo only because the reopened editor holds the drawing.
    const offers = () =>
      toast.mock.calls.filter(([options]) => options.title === "Cleared the board");
    expect(offers()).toHaveLength(1);
    await screen.getByRole("button", { name: "Clear board" }).click();
    expect(offers()).toHaveLength(2);
  });
});
