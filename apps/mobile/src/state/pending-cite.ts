import { useAtomValue } from "@effect/atom-react";
import type { AssistantCitation, MessageId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { HeldSelection } from "../lib/heldSelection";
import { appAtomRegistry } from "./atom-registry";

/** Where a cited passage sat, so it stays marked: the Markdown block of its message and the rects in it. */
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
  /** The quote without its comment. */
  readonly citation: AssistantCitation;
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
export function usePendingCitation(threadKey: string): AssistantCitation | null {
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
  return cite !== null && cite.citation.messageId === messageId ? cite.held : null;
}

export function useHeldCiteSelection(
  source: { readonly threadKey: string; readonly messageId: MessageId } | null,
): HeldCiteSelection | null {
  return useAtomValue(
    source === null ? NO_PENDING_CITE_ATOM : pendingCiteAtom(source.threadKey),
    (cite) => heldCiteSelectionIn(cite, source?.messageId),
  );
}
