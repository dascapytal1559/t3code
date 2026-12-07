import { useAtomValue } from "@effect/atom-react";
import type { Citation, FileCitation, MessageId } from "@t3tools/contracts";
import { isFileCitation } from "@t3tools/shared/assistantCitations";
import { Atom } from "effect/reactivity";

import type { HeldSelection } from "../lib/heldSelection";
import { appAtomRegistry } from "./atom-registry";

/**
 * Where a cited passage sat, so it stays marked: the Markdown block it was selected in and the
 * rects in it. `path` names the block within its message, or within its file.
 */
export interface HeldCiteSelection extends HeldSelection {
  readonly path: string;
  /** The block's Markdown when the rects were read; a changed block has moved its text. */
  readonly markdown: string;
}

/**
 * Fork: the quote a thread's composer is taken over by, from Cite until it is finalised into the
 * draft or deleted. In memory only: the marked selection means nothing after a restart.
 */
export interface PendingCite {
  /** The quote without its comment: a passage of a reply, or of a file. */
  readonly citation: Citation;
  readonly comment: string;
  /** Null where the platform cannot say where the selection sat. */
  readonly held: HeldCiteSelection | null;
}

// Kept alive so a quote survives leaving its thread and coming back.
const pendingCiteAtom = Atom.family((_threadKey: string) =>
  Atom.make<PendingCite | null>(null).pipe(Atom.keepAlive, Atom.withLabel("mobile:pending-cite")),
);

const NO_PENDING_CITE_ATOM = Atom.make<PendingCite | null>(null);

export function readPendingCite(threadKey: string): PendingCite | null {
  return appAtomRegistry.get(pendingCiteAtom(threadKey));
}

export function startPendingCite(
  threadKey: string,
  cite: Pick<PendingCite, "citation" | "held">,
): void {
  appAtomRegistry.set(pendingCiteAtom(threadKey), { ...cite, comment: "" });
}

export function setPendingCiteComment(threadKey: string, comment: string): void {
  const cite = readPendingCite(threadKey);
  if (cite && cite.comment !== comment) {
    appAtomRegistry.set(pendingCiteAtom(threadKey), { ...cite, comment });
  }
}

export function clearPendingCite(threadKey: string): void {
  appAtomRegistry.set(pendingCiteAtom(threadKey), null);
}

/** The quote being cited, without its comment: typing a comment re-renders only its editor. */
export function usePendingCitation(threadKey: string): Citation | null {
  return useAtomValue(pendingCiteAtom(threadKey), (cite) => cite?.citation ?? null);
}

export function usePendingCiteComment(threadKey: string): string {
  return useAtomValue(pendingCiteAtom(threadKey), (cite) => cite?.comment ?? "");
}

/** The selection to keep marked in one message; every other message has none. */
export function heldCiteSelectionIn(
  cite: PendingCite | null,
  messageId: MessageId | undefined,
): HeldCiteSelection | null {
  return cite !== null && !isFileCitation(cite.citation) && cite.citation.messageId === messageId
    ? cite.held
    : null;
}

export function useHeldCiteSelection(
  source: { readonly threadKey: string; readonly messageId: MessageId } | null,
): HeldCiteSelection | null {
  return useAtomValue(
    source === null ? NO_PENDING_CITE_ATOM : pendingCiteAtom(source.threadKey),
    (cite) => heldCiteSelectionIn(cite, source?.messageId),
  );
}

/** A file as a citation names it: the environment it is on and its full path. */
export type CitedFile = Pick<FileCitation, "environmentId" | "path">;

/** The quote being cited when it is a passage of this file; a quote from anywhere else is not. */
export function pendingFileCiteIn(cite: PendingCite | null, file: CitedFile | null) {
  return cite !== null &&
    file !== null &&
    isFileCitation(cite.citation) &&
    cite.citation.environmentId === file.environmentId &&
    cite.citation.path === file.path
    ? { citation: cite.citation, held: cite.held }
    : null;
}

/** Whether the thread's open quote is a passage of this file: its viewer then shows the quote's box. */
export function useCitingFile(threadKey: string | null, file: CitedFile | null): boolean {
  return useAtomValue(
    threadKey === null ? NO_PENDING_CITE_ATOM : pendingCiteAtom(threadKey),
    (cite) => pendingFileCiteIn(cite, file) !== null,
  );
}

/** The selection to keep marked in this file's rendered page. */
export function useHeldFileCiteSelection(
  threadKey: string | null,
  file: CitedFile | null,
): HeldCiteSelection | null {
  return useAtomValue(
    threadKey === null ? NO_PENDING_CITE_ATOM : pendingCiteAtom(threadKey),
    (cite) => pendingFileCiteIn(cite, file)?.held ?? null,
  );
}
