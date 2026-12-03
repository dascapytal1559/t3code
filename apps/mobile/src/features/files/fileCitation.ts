import type { EnvironmentId, FileCitation } from "@t3tools/contracts";

import type { SelectionContext } from "../../lib/heldSelection";

/** 1-based source lines, inclusive. */
export interface LineRange {
  readonly startLine: number;
  readonly endLine: number;
}

const WORD = /[\p{L}\p{N}]+/gu;
const LINK_DESTINATION = /\]\([^)]*\)/g;
const HTML_TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?\/?>/g;
// How far a rendered word may sit from the one before it: markup adds words the page does not
// show, such as an image's alt text or a list's numbers.
const GAP = 48;
// How far a word of the text around the selection may sit from the one matched before it.
const CONTEXT_GAP = 4;

interface SourceWord {
  readonly word: string;
  readonly line: number;
}

const words = (text: string) => Array.from(text.matchAll(WORD), (match) => match[0].toLowerCase());

export function splitSourceLines(source: string): string[] {
  return source.split(/\r\n|\r|\n/);
}

function sourceWords(lines: readonly string[], firstLine: number): SourceWord[] {
  return lines.flatMap((text, index) =>
    words(text.replace(LINK_DESTINATION, "]").replace(HTML_TAG, " ")).map((word) => ({
      word,
      line: firstLine + index,
    })),
  );
}

interface Candidate {
  readonly first: number;
  readonly last: number;
  /** Lower is closer: selected words the source lacks, and source words the selection skips. */
  readonly cost: number;
}

/** A selection may start or end inside a word, so its outer words match as parts of one. */
function matchesAt(source: string, selected: readonly string[], index: number): boolean {
  const word = selected[index]!;
  if (selected.length === 1) return source.includes(word);
  if (index === 0) return source.endsWith(word);
  if (index === selected.length - 1) return source.startsWith(word);
  return source === word;
}

function candidateAt(
  source: readonly SourceWord[],
  selected: readonly string[],
  start: number,
  skipped: number,
): Candidate | null {
  let cursor = start;
  let missing = skipped;
  for (let index = skipped + 1; index < selected.length; index += 1) {
    const limit = Math.min(source.length - 1, cursor + GAP);
    let next = cursor + 1;
    while (next <= limit && !matchesAt(source[next]!.word, selected, index)) next += 1;
    if (next > limit) missing += 1;
    else cursor = next;
  }
  const matched = selected.length - missing;
  // A renumbered list or a label the app wrote may add a word; more than that is another passage.
  if (missing > Math.max(1, Math.floor(selected.length / 4))) return null;
  return { first: start, last: cursor, cost: missing * 4 + (cursor - start + 1 - matched) };
}

/** How many of the context's words sit, in order, just outside the candidate. */
function contextScore(
  source: readonly SourceWord[],
  candidate: Candidate,
  before: readonly string[],
  after: readonly string[],
): number {
  let score = 0;
  let cursor = candidate.first;
  // Walked backwards by index: Hermes lacks toReversed.
  for (let index = before.length - 1; index >= 0; index -= 1) {
    const word = before[index]!;
    const limit = Math.max(0, cursor - 1 - CONTEXT_GAP);
    let previous = cursor - 1;
    while (previous >= limit && source[previous]!.word !== word) previous -= 1;
    if (previous < limit) continue;
    score += 1;
    cursor = previous;
  }
  cursor = candidate.last;
  for (const word of after) {
    const limit = Math.min(source.length - 1, cursor + 1 + CONTEXT_GAP);
    let next = cursor + 1;
    while (next <= limit && source[next]!.word !== word) next += 1;
    if (next > limit) continue;
    score += 1;
    cursor = next;
  }
  return score;
}

function contentLines(lines: readonly string[], firstLine: number): LineRange {
  const first = lines.findIndex((line) => line.trim() !== "");
  const last = lines.findLastIndex((line) => line.trim() !== "");
  return first === -1
    ? { startLine: firstLine, endLine: firstLine + Math.max(0, lines.length - 1) }
    : { startLine: firstLine + first, endLine: firstLine + last };
}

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
  const selected = words(input.text);
  const source = sourceWords(input.lines, input.firstLine);
  const candidates: Candidate[] = [];
  // The first words may be ones the source lacks; the passage then starts at a later one.
  for (let skipped = 0; skipped < Math.min(2, selected.length) && candidates.length === 0;) {
    for (let start = 0; start < source.length; start += 1) {
      if (!matchesAt(source[start]!.word, selected, skipped)) continue;
      const candidate = candidateAt(source, selected, start, skipped);
      if (candidate) candidates.push(candidate);
    }
    skipped += 1;
  }
  if (candidates.length === 0) return contentLines(input.lines, input.firstLine);
  const cost = Math.min(...candidates.map((candidate) => candidate.cost));
  let closest = candidates.filter((candidate) => candidate.cost === cost);
  if (closest.length > 1 && input.context) {
    // All of it counts: a paragraph repeated whole differs only as far away as its heading.
    // The edge words may be cut mid-word by the context's length limit.
    const before = words(input.context.before).slice(1);
    const after = words(input.context.after).slice(0, -1);
    const scored = closest.map((candidate) => ({
      candidate,
      score: contextScore(source, candidate, before, after),
    }));
    const best = Math.max(...scored.map(({ score }) => score));
    closest = scored.filter(({ score }) => score === best).map(({ candidate }) => candidate);
  }
  return {
    startLine: Math.min(...closest.map((candidate) => source[candidate.first]!.line)),
    endLine: Math.max(...closest.map((candidate) => source[candidate.last]!.line)),
  };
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
