import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  exportToBlob,
  FONT_FAMILY,
  MainMenu,
  viewportCoordsToSceneCoords,
  WelcomeScreen,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawElement, FileId } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  DataURL,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import { ClipboardCopyIcon, MessageSquarePlusIcon, Trash2Icon } from "lucide-react";
import { msg, T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import { readFileAsDataUrl } from "../../lib/imageCompression";
import { isElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { randomUUID } from "../../lib/utils";
import { m } from "../../i18n/messages";
import { focusedClipboard } from "../../threadPopoutStore";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { attachBoardImage, type BoardAttachTarget } from "./boardAttach";
import {
  type BoardSnapshot,
  createBoardSaver,
  loadBoard,
  restoreClearedElements,
  restoreSavedBoard,
  saveBoard,
  toBoardSnapshot,
} from "./boardStorage";
import { configureExcalidrawAssets } from "./excalidrawAssets";

configureExcalidrawAssets();

const SAVE_DELAY_MS = 400;
const UNDO_CLEAR_MS = 8_000;
const EXPORT_MAX_EDGE = 4096;

const DEFAULT_APP_STATE = {
  currentItemStrokeColor: "#e03131",
  currentItemRoughness: 0,
  currentItemFontFamily: FONT_FAMILY.Nunito,
} satisfies Partial<AppState>;

async function loadInitialData(): Promise<ExcalidrawInitialDataState> {
  const saved = await loadBoard().catch((error: unknown) => {
    toastManager.add({
      type: "error",
      title: m(msg("Could not load the saved board")),
      description: errorMessage(error),
    });
    return null;
  });
  if (!saved) return { appState: DEFAULT_APP_STATE };
  return {
    elements: saved.elements,
    files: saved.files,
    appState: {
      ...DEFAULT_APP_STATE,
      scrollX: saved.viewport.scrollX,
      scrollY: saved.viewport.scrollY,
      zoom: { value: saved.viewport.zoom as AppState["zoom"]["value"] },
    },
  };
}

function isWritableTarget(target: EventTarget | null) {
  return (
    isElementOfAnyWindow(target) &&
    (target.matches("input, textarea") || (target as HTMLElement).isContentEditable)
  );
}

function readImageSize(dataUrl: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () =>
      resolve({ width: image.naturalWidth, height: image.naturalHeight }),
    );
    image.addEventListener("error", () =>
      reject(new Error(m(msg("The pasted image could not be read.")))),
    );
    image.src = dataUrl;
  });
}

/** Pastes centre on the viewport; Excalidraw's own paste needs the pointer over the canvas. */
async function pasteImagesAtViewportCentre(
  api: ExcalidrawImperativeAPI,
  images: File[],
  view: Window,
) {
  const appState = api.getAppState();
  const centre = viewportCoordsToSceneCoords(
    {
      clientX: appState.offsetLeft + appState.width / 2,
      clientY: appState.offsetTop + appState.height / 2,
    },
    appState,
  );
  const zoom = appState.zoom.value;
  const added: ExcalidrawElement[] = [];
  for (const [index, image] of images.entries()) {
    const dataURL = (await readFileAsDataUrl(image)) as DataURL;
    const natural = await readImageSize(dataURL);
    const scale = Math.min(
      1 / view.devicePixelRatio,
      (0.8 * appState.width) / zoom / natural.width,
      (0.8 * appState.height) / zoom / natural.height,
    );
    const width = natural.width * scale;
    const height = natural.height * scale;
    const fileId = randomUUID() as FileId;
    api.addFiles([
      {
        id: fileId,
        dataURL,
        mimeType: image.type as BinaryFileData["mimeType"],
        created: Date.now(),
      },
    ]);
    const offset = (index * 24) / zoom;
    added.push(
      ...convertToExcalidrawElements([
        {
          type: "image",
          fileId,
          x: centre.x - width / 2 + offset,
          y: centre.y - height / 2 + offset,
          width,
          height,
        },
      ]),
    );
  }
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...added],
    appState: {
      selectedElementIds: Object.fromEntries(added.map((element) => [element.id, true])),
    },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** The selection when there is one, else the whole board. */
function exportBoardPng(api: ExcalidrawImperativeAPI) {
  const appState = api.getAppState();
  const all = api.getSceneElements();
  const selected = all.filter((element) => appState.selectedElementIds[element.id]);
  const elements = selected.length > 0 ? selected : all;
  if (elements.length === 0) return null;
  return exportToBlob({
    elements,
    files: api.getFiles(),
    appState: { ...appState, exportBackground: true, exportWithDarkMode: false },
    mimeType: "image/png",
    exportPadding: 16,
    getDimensions: (width: number, height: number) => {
      const scale = Math.min(2, EXPORT_MAX_EDGE / Math.max(width, height));
      return { width: width * scale, height: height * scale, scale };
    },
  });
}

function emptyBoardToast() {
  toastManager.add({
    type: "info",
    title: m(msg("The board is empty")),
    description: m(msg("Paste a screenshot first.")),
  });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : m(msg("Try again."));
}

/** The board on screen, so a clear's Undo still lands after its panel closes or reopens. */
let shownBoard: ExcalidrawImperativeAPI | null = null;

async function restoreClearedBoard(cleared: BoardSnapshot) {
  const api = shownBoard;
  if (!api) return restoreSavedBoard(cleared);
  api.addFiles(Object.values(cleared.files));
  api.updateScene({
    elements: restoreClearedElements(api.getSceneElementsIncludingDeleted(), cleared.elements),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

function offerUndoClear(cleared: BoardSnapshot) {
  const id = toastManager.add({
    type: "info",
    title: m(msg("Cleared the board")),
    timeout: UNDO_CLEAR_MS,
    actionProps: {
      children: m(msg("Undo")),
      onClick: () => {
        toastManager.close(id);
        void restoreClearedBoard(cleared).catch((error: unknown) =>
          toastManager.add({
            type: "error",
            title: m(msg("Could not restore the board")),
            description: errorMessage(error),
          }),
        );
      },
    },
  });
}

/** The paste reaches the board only while focus is in the panel showing it, never the chat beside it. */
function isPasteForBoard(board: HTMLElement, event: ClipboardEvent) {
  if (isWritableTarget(event.target)) return false;
  const panel = board.closest('[data-workspace-area="panel"]') ?? board;
  const focused = board.ownerDocument.activeElement;
  return focused !== null && panel.contains(focused);
}

export function BoardPanel(props: { readonly composerDraftTarget: BoardAttachTarget | null }) {
  const { composerDraftTarget } = props;
  const { resolvedTheme } = useTheme();
  const gt = useGT();
  const view = useOwnerWindow();
  const boardRef = useRef<HTMLDivElement>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saver] = useState(() =>
    createBoardSaver(
      (snapshot) =>
        void saveBoard(snapshot).catch((error: unknown) =>
          toastManager.add({
            type: "error",
            title: m(msg("Could not save the board")),
            description: errorMessage(error),
          }),
        ),
      SAVE_DELAY_MS,
    ),
  );

  const handleChange = (
    elements: ReadonlyArray<ExcalidrawElement>,
    appState: AppState,
    files: BinaryFiles,
  ) => {
    setHasSelection(
      elements.some((element) => !element.isDeleted && appState.selectedElementIds[element.id]),
    );
    saver.change(elements, appState, files);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- flushes the pending IndexedDB save when the page hides or the board unmounts
  useEffect(() => {
    view.addEventListener("pagehide", saver.flush);
    return () => {
      view.removeEventListener("pagehide", saver.flush);
      saver.flush();
    };
  }, [saver, view]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks the mounted editor for clear's Undo, which outlives the panel
  useEffect(() => {
    if (!api) return;
    shownBoard = api;
    return () => {
      if (shownBoard === api) shownBoard = null;
    };
  }, [api]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- intercepts window paste so screenshots land on the board wherever the pointer is in its panel
  useEffect(() => {
    const board = boardRef.current;
    if (!api || !board) return;
    const onPaste = (event: ClipboardEvent) => {
      if (!isPasteForBoard(board, event)) return;
      const images = [...(event.clipboardData?.files ?? [])].filter((file) =>
        file.type.startsWith("image/"),
      );
      if (images.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      void pasteImagesAtViewportCentre(api, images, view).catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: m(msg("Could not paste the image")),
          description: errorMessage(error),
        }),
      );
    };
    view.addEventListener("paste", onPaste, true);
    return () => view.removeEventListener("paste", onPaste, true);
  }, [api, view]);

  const copyPng = async () => {
    if (!api) return;
    const png = exportBoardPng(api);
    if (!png) return emptyBoardToast();
    try {
      await focusedClipboard().write([new ClipboardItem({ "image/png": png })]);
      toastManager.add({
        type: "success",
        title: hasSelection ? gt`Copied the selection` : gt`Copied the board`,
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not copy`,
        description: errorMessage(error),
      });
    }
  };

  const attachToChat = async () => {
    if (!api || busy || composerDraftTarget === null) return;
    const exporting = exportBoardPng(api);
    if (!exporting) return emptyBoardToast();
    setBusy(true);
    try {
      await attachBoardImage(composerDraftTarget, await exporting);
      toastManager.add({
        type: "success",
        title: hasSelection ? gt`Attached the selection to chat` : gt`Attached the board to chat`,
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not attach the board`,
        description: errorMessage(error),
      });
    }
    setBusy(false);
  };

  const clear = () => {
    if (!api) return;
    const cleared = toBoardSnapshot(api.getSceneElements(), api.getAppState(), api.getFiles());
    api.updateScene({ elements: [], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    boardRef.current?.querySelector<HTMLElement>(".excalidraw-container")?.focus();
    if (cleared.elements.length > 0) offerUndoClear(cleared);
  };

  return (
    <div ref={boardRef} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-end gap-1.5 border-b px-2 py-1.5">
        <Button size="xs" variant="ghost" disabled={!api} onClick={() => void copyPng()}>
          <ClipboardCopyIcon />
          {hasSelection ? gt`Copy selection` : gt`Copy board`}
        </Button>
        {composerDraftTarget === null ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={!api || busy}
            onClick={() => void attachToChat()}
          >
            <MessageSquarePlusIcon />
            {hasSelection ? gt`Attach selection to chat` : gt`Attach board to chat`}
          </Button>
        )}
        <Button
          size="icon-xs"
          variant="ghost-destructive"
          aria-label={gt`Clear board`}
          disabled={!api}
          onClick={clear}
        >
          <Trash2Icon />
        </Button>
      </div>
      {/* The canvas owns its keys: letters pick tools, Cmd+Z undoes strokes, Delete removes. */}
      <div
        role="application"
        aria-label={gt({ context: "side panel tab showing a kanban board" })`Board`}
        data-editable-canvas
        className="relative min-h-0 flex-1"
      >
        <Excalidraw
          excalidrawAPI={setApi}
          initialData={loadInitialData}
          onChange={handleChange}
          theme={resolvedTheme}
          UIOptions={{
            canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false },
          }}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
            <MainMenu.DefaultItems.Help />
          </MainMenu>
          <WelcomeScreen>
            <WelcomeScreen.Center>
              <WelcomeScreen.Center.Heading>
                <T>Paste a screenshot or drop an image here</T>
              </WelcomeScreen.Center.Heading>
            </WelcomeScreen.Center>
            <WelcomeScreen.Hints.ToolbarHint />
          </WelcomeScreen>
        </Excalidraw>
      </div>
    </div>
  );
}
