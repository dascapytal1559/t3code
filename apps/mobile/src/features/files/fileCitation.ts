import type { EnvironmentId, FileCitation } from "@t3tools/contracts";
import {
  citedWordLines,
  contentLines,
  markdownSourceWords,
  type LineRange,
} from "@t3tools/shared/fileCitationLines";

import type { SelectionContext } from "../../lib/heldSelection";

export { splitSourceLines, type LineRange } from "@t3tools/shared/fileCitationLines";

/**
 * Fork: the source lines a selection in rendered Markdown came from, found by matching its
 * words in order, since the phone is not told where in the source it sits. A passage repeated
 * with nothing to tell the places apart covers them all; one not found takes all of `lines`.
 */
export function citedSourceLines(input: {
  /** The source the selection was rendered from: a whole file or one piece of it. */
  readonly lines: readonly string[];
  /** The file line `lines` starts at. */
  readonly firstLine: number;
  readonly text: string;
  readonly context: SelectionContext | null;
}): LineRange {
  return (
    citedWordLines({
      source: markdownSourceWords(input.lines, input.firstLine),
      text: input.text,
      context: input.context,
    }) ?? contentLines(input.lines, input.firstLine)
  );
}

/** The citation the desktop's file viewer builds: the file's full path, its lines, the quote. */
export function buildFileCitation(input: {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  readonly lines: LineRange;
  readonly text: string;
}): FileCitation | null {
  const text = input.text.trim();
  if (text.length === 0 || input.path.length === 0) return null;
  const { startLine, endLine } = input.lines;
  return {
    environmentId: input.environmentId,
    path: input.path,
    startLine: Math.max(1, Math.min(startLine, endLine)),
    endLine: Math.max(1, startLine, endLine),
    text,
  };
}
