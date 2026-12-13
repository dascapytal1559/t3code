import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type ContextMenuItem,
  type EnvironmentId,
} from "@t3tools/contracts";
import { citedHtmlLines } from "@t3tools/shared/fileCitationLines";
import {
  FILE_PREVIEW_CLEAR_SELECTION_MESSAGE,
  filePreviewActionsMessage,
  type FilePreviewSelection,
  isFilePreviewReady,
  readFilePreviewContextMenu,
  readFilePreviewOpenFile,
  readFilePreviewSelection,
} from "@t3tools/shared/filePreviewActions";
import { msg, useGT } from "gt-react";
import { QuoteIcon } from "lucide-react";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { m } from "~/i18n/messages";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  isSelectionRectVisible,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";
import { readLocalApi } from "~/localApi";

import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";
import { CiteInComposerContext } from "./citeInComposerContext";
import { buildFileCitation } from "./fileCitation";

/** What a workspace page shown in the panel may do: Cite its text and open its file links. */
export interface FileFrameFile {
  /** The page's source, to find a quote's lines; null where the file did not load whole. */
  readonly cite: {
    readonly environmentId: EnvironmentId;
    /** The file's full path, as the agent reads it. */
    readonly path: string;
    readonly source: string;
  } | null;
  /** Opens a link the page wrote to another file, as a Markdown file's links open. */
  readonly openFile: ((href: string) => void) | null;
}

interface FrameSelection {
  readonly frame: HTMLIFrameElement;
  readonly selection: FilePreviewSelection;
}

type FileSelectionAction = "cite" | "copy";

/**
 * Fork: Cite and file links for a workspace HTML page. The page's own frame reports its selection
 * and its link clicks (FILE_PREVIEW_ACTIONS_SCRIPT); this offers the same Cite as a Markdown
 * file's rendered view. A page's script can send the same reports, so a selection shows actions
 * only in the focused frame, and a menu or a link opens only on the reader's own input.
 */
export function FileFrameActions({
  container,
  file,
}: {
  container: HTMLElement | null;
  file: FileFrameFile;
}) {
  const cite = use(CiteInComposerContext);
  const view = useOwnerWindow();
  const gt = useGT();
  const portalContainer = usePortalContainer();
  const [selected, setSelected] = useState<FrameSelection | null>(null);
  // The latest report, read by a context menu that arrives before the next render.
  const latest = useRef<FrameSelection | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  // Stands in for the quoted text, which lives in another document, as the comment box's anchor.
  const anchorRef = useRef<HTMLSpanElement>(null);
  const citeFile = cite === null ? null : file.cite;

  const select = (next: FrameSelection | null) => {
    latest.current = next;
    setSelected(next);
  };
  const citeSelection = (current: FrameSelection): boolean => {
    const anchor = anchorRef.current;
    if (citeFile === null || cite === null || anchor === null || container === null) return false;
    const { text, before, after, last } = current.selection;
    if (text.trim().length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) return false;
    const citation = buildFileCitation({
      environmentId: citeFile.environmentId,
      path: citeFile.path,
      lines: citedHtmlLines({ source: citeFile.source, text, context: { before, after } }),
      text: text.trim(),
    });
    if (citation === null) return false;
    // The frame fills the container, so the page's viewport is the container's box.
    Object.assign(anchor.style, {
      left: `${last.x}px`,
      top: `${last.y}px`,
      width: `${last.width}px`,
      height: `${last.height}px`,
    });
    const range = view.document.createRange();
    range.selectNode(anchor);
    if (!cite(citation, { source: container, range, viewport: container })) return false;
    current.frame.contentWindow?.postMessage(FILE_PREVIEW_CLEAR_SELECTION_MESSAGE, "*");
    select(null);
    return true;
  };
  const showMenu = (frame: HTMLIFrameElement, at: { x: number; y: number; keyboard: boolean }) => {
    const current = latest.current;
    const api = readLocalApi();
    if (!api || current?.frame !== frame) return;
    const bounds = frame.getBoundingClientRect();
    const { last, text } = current.selection;
    const tooLong = text.trim().length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
    const items: ContextMenuItem<FileSelectionAction>[] = [
      {
        id: "cite",
        label: tooLong
          ? m(msg("Shorten selection to cite"))
          : m(msg({ context: "verb, quote the selection in the composer" })`Cite`),
        disabled: tooLong,
      },
      { id: "copy", label: m(msg({ context: "verb" })`Copy`), separatorBefore: true },
    ];
    const position = at.keyboard
      ? { x: bounds.left + last.x + last.width, y: bounds.top + last.y + last.height }
      : { x: bounds.left + at.x, y: bounds.top + at.y };
    void api.contextMenu
      .show(items, position, at.keyboard ? "keyboard" : "mouse")
      .then((choice) => {
        if (choice === "cite") citeSelection(current);
        else if (choice === "copy") void writeTextToClipboard(text);
      });
  };
  const offersCite = citeFile !== null;
  const offersContextMenu = offersCite && readLocalApi() !== undefined;
  const offersLinks = file.openFile !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a page asks what the panel offers once, when it loads, so a change is sent to the frames
  useEffect(() => {
    if (container === null) return;
    const message = filePreviewActionsMessage({
      cite: offersCite,
      contextMenu: offersContextMenu,
      links: offersLinks,
    });
    for (const frame of container.querySelectorAll("iframe")) {
      frame.contentWindow?.postMessage(message, "*");
    }
  }, [container, offersCite, offersContextMenu, offersLinks]);
  const onMessage = useEffectEvent((event: MessageEvent) => {
    if (container === null || event.source === null) return;
    const frame = Array.from(container.querySelectorAll("iframe")).find(
      (candidate) => candidate.contentWindow === event.source,
    );
    if (frame === undefined) return;
    if (isFilePreviewReady(event.data)) {
      frame.contentWindow?.postMessage(
        filePreviewActionsMessage({
          cite: offersCite,
          contextMenu: offersContextMenu,
          links: offersLinks,
        }),
        "*",
      );
      return;
    }
    // A revision still loading under the shown one is inert until it replaces it.
    if (frame.inert) return;
    const focused = frame.ownerDocument.activeElement === frame;
    const selection = readFilePreviewSelection(event.data);
    if (selection !== undefined) {
      select(selection !== null && focused && citeFile !== null ? { frame, selection } : null);
      return;
    }
    if (!focused || view.navigator.userActivation?.isActive === false) return;
    const menu = readFilePreviewContextMenu(event.data);
    if (menu !== undefined) {
      showMenu(frame, menu);
      return;
    }
    const href = readFilePreviewOpenFile(event.data);
    if (href !== undefined) file.openFile?.(href);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the page frames' reports
  useEffect(() => {
    const listener = (event: MessageEvent) => onMessage(event);
    view.addEventListener("message", listener);
    return () => view.removeEventListener("message", listener);
  }, [view]);
  const clearSelection = useEffectEvent(() => select(null));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the actions go once focus leaves the page, as its selection stops being the reader's
  useEffect(() => {
    if (selected === null) return;
    const onFocusIn = () => {
      if (view.document.activeElement !== selected.frame) clearSelection();
    };
    view.document.addEventListener("focusin", onFocusIn);
    return () => view.document.removeEventListener("focusin", onFocusIn);
  }, [selected, view]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the frame and the toolbar DOM nodes and places the toolbar beside the selection before paint
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || selected === null) return;
    const bounds = selected.frame.getBoundingClientRect();
    const { x, y, width, height } = selected.selection.bounds;
    const selection = new DOMRect(bounds.left + x, bounds.top + y, width, height);
    // A selection scrolled out of the page's view keeps no actions on screen.
    const shown = isSelectionRectVisible(selection, [bounds]);
    toolbar.style.visibility = shown ? "" : "hidden";
    if (!shown) return;
    const windowSize = { width: view.innerWidth, height: view.innerHeight };
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds, viewport: windowSize })}px`;
    const position = resolveSelectionToolbarPosition({
      bounds,
      selection,
      anchorLeft: selection.left,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport: windowSize,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  const tooLong =
    selected !== null && selected.selection.text.trim().length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  return (
    <>
      <span ref={anchorRef} aria-hidden="true" className="pointer-events-none absolute" />
      {selected !== null
        ? createPortal(
            <div
              ref={toolbarRef}
              role="toolbar"
              aria-label={gt`Selection actions`}
              className="fixed z-50 flex flex-wrap gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              onPointerDown={(event) => event.preventDefault()}
            >
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={tooLong}
                aria-label={
                  tooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`
                }
                onClick={() => citeSelection(selected)}
              >
                <QuoteIcon aria-hidden="true" />
                {tooLong
                  ? gt`Shorten selection`
                  : gt({ context: "verb, button that quotes the selected text" })`Cite`}
              </Button>
            </div>,
            portalContainer ?? view.document.body,
          )
        : null}
    </>
  );
}
