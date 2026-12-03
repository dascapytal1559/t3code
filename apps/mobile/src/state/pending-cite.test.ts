import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type AssistantCitation,
  type FileCitation,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  clearPendingCite,
  heldCiteSelectionIn,
  pendingFileCiteIn,
  readPendingCite,
  setPendingCiteComment,
  startPendingCite,
  type HeldCiteSelection,
} from "./pending-cite";

const THREAD = "environment-1:thread-1";
const OTHER_THREAD = "environment-1:thread-2";

function quote(messageId: string, text: string): AssistantCitation {
  return {
    version: 1,
    environmentId: EnvironmentId.make("environment-1"),
    threadId: ThreadId.make("thread-1"),
    messageId: MessageId.make(messageId),
    text,
    start: 0,
    end: text.length,
    prefix: "",
    suffix: "",
  };
}

const fileQuote: FileCitation = {
  environmentId: EnvironmentId.make("environment-1"),
  path: "/repo/docs/notes.md",
  startLine: 4,
  endLine: 6,
  text: "The harbour opens at dawn.",
};

const held: HeldCiteSelection = {
  width: 320,
  height: 60,
  rects: [{ x: 0, y: 0, width: 120, height: 20 }],
  path: "0:0",
  markdown: "The quick brown fox",
};

afterEach(() => {
  clearPendingCite(THREAD);
  clearPendingCite(OTHER_THREAD);
});

describe("pending cite", () => {
  it("holds one quote per thread, with its comment, until it is cleared", () => {
    startPendingCite(THREAD, { citation: quote("message-1", "quick brown"), held });
    setPendingCiteComment(THREAD, "why brown?");

    expect(readPendingCite(THREAD)).toEqual({
      citation: quote("message-1", "quick brown"),
      comment: "why brown?",
      held,
    });
    expect(readPendingCite(OTHER_THREAD)).toBeNull();

    clearPendingCite(THREAD);
    expect(readPendingCite(THREAD)).toBeNull();
  });

  it("starts the next quote with an empty comment", () => {
    startPendingCite(THREAD, { citation: quote("message-1", "quick"), held });
    setPendingCiteComment(THREAD, "first");

    startPendingCite(THREAD, { citation: quote("message-2", "fox"), held: null });

    expect(readPendingCite(THREAD)).toEqual({
      citation: quote("message-2", "fox"),
      comment: "",
      held: null,
    });
  });

  it("drops a comment typed after its quote is gone", () => {
    setPendingCiteComment(THREAD, "late keystroke");

    expect(readPendingCite(THREAD)).toBeNull();
  });

  it("marks the selection only in the message it was cited from", () => {
    startPendingCite(THREAD, { citation: quote("message-1", "quick brown"), held });
    const cite = readPendingCite(THREAD);

    expect(heldCiteSelectionIn(cite, MessageId.make("message-1"))).toBe(held);
    expect(heldCiteSelectionIn(cite, MessageId.make("message-2"))).toBeNull();
    expect(heldCiteSelectionIn(null, MessageId.make("message-1"))).toBeNull();
  });

  it("holds a passage of a file as the thread's quote, marked only in that file", () => {
    startPendingCite(THREAD, { citation: fileQuote, held });
    setPendingCiteComment(THREAD, "still true?");
    const cite = readPendingCite(THREAD);

    expect(cite).toEqual({ citation: fileQuote, comment: "still true?", held });
    expect(pendingFileCiteIn(cite, fileQuote)).toEqual({ citation: fileQuote, held });
    expect(pendingFileCiteIn(cite, { ...fileQuote, path: "/repo/docs/other.md" })).toBeNull();
    expect(
      pendingFileCiteIn(cite, { ...fileQuote, environmentId: EnvironmentId.make("environment-2") }),
    ).toBeNull();
    expect(pendingFileCiteIn(cite, null)).toBeNull();
    // No message holds a file's mark.
    expect(heldCiteSelectionIn(cite, MessageId.make("message-1"))).toBeNull();
  });

  it("does not show a reply's quote in a file", () => {
    startPendingCite(THREAD, { citation: quote("message-1", "quick brown"), held });

    expect(pendingFileCiteIn(readPendingCite(THREAD), fileQuote)).toBeNull();
  });
});
