import { decodeString } from "micromark-util-decode-string";

/**
 * Fork: the source lines a passage selected in a rendered file came from, found by matching
 * its words in order against the source. The phone's Markdown view and every HTML page are told
 * only the selected text and the text around it, never where in the source it sits.
 */

/** 1-based source lines, inclusive. */
export interface LineRange {
  readonly startLine: number;
  readonly endLine: number;
}

/** The text on each side of a selection, in the view it was made in. */
export interface CitedTextContext {
  readonly before: string;
  readonly after: string;
}

export interface SourceWord {
  readonly word: string;
  readonly line: number;
}

const WORD = /[\p{L}\p{N}]+/gu;
const LINK_DESTINATION = /\]\([^)]*\)/g;
const HTML_TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?\/?>/g;
// How far a rendered word may sit from the one before it: markup adds words the page does not
// show, such as an image's alt text or a list's numbers.
const GAP = 48;
// How far a word of the text around the selection may sit from the one matched before it.
const CONTEXT_GAP = 4;

const words = (text: string) => Array.from(text.matchAll(WORD), (match) => match[0].toLowerCase());

/** Markdown source words, with link targets and inline HTML tags left out. */
export function markdownSourceWords(lines: readonly string[], firstLine: number): SourceWord[] {
  return lines.flatMap((text, index) =>
    words(text.replace(LINK_DESTINATION, "]").replace(HTML_TAG, " ")).map((word) => ({
      word,
      line: firstLine + index,
    })),
  );
}

// Comments, elements whose text a page never shows as its own (scripts, styles, a template's
// inert copy, fallbacks a scripted frame skips), tags with their attributes, and declarations.
const HTML_MARKUP =
  /<!--[\s\S]*?(?:-->|$)|<(script|style|noscript|template|textarea|title|iframe|noembed|noframes)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?(?:<\/\1\s*>|$)|<\/?[A-Za-z][^\s/>]*(?:[^>"']|"[^"]*"|'[^']*')*>|<[!?][^>]*>/gi;
const LINE_BREAK = /\r\n|\r|\n/;
const LINE_BREAKS = /\r\n|\r|\n/g;

/** The words an HTML page shows from its own source, each with the line it was written on. */
function htmlSourceWords(source: string): SourceWord[] {
  const result: SourceWord[] = [];
  let line = 1;
  let at = 0;
  const addText = (text: string) => {
    text.split(LINE_BREAK).forEach((piece, index) => {
      if (index > 0) line += 1;
      // Character references never span a line break.
      for (const word of words(decodeString(piece))) result.push({ word, line });
    });
  };
  for (const match of source.matchAll(HTML_MARKUP)) {
    addText(source.slice(at, match.index));
    line += match[0].match(LINE_BREAKS)?.length ?? 0;
    at = match.index + match[0].length;
  }
  addText(source.slice(at));
  return result;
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
  // A renumbered list or a label the app wrote may add a word; more than that is another passage.
  const allowed = Math.max(1, Math.floor(selected.length / 4));
  let cursor = start;
  let missing = skipped;
  for (let index = skipped + 1; index < selected.length; index += 1) {
    const limit = Math.min(source.length - 1, cursor + GAP);
    let next = cursor + 1;
    while (next <= limit && !matchesAt(source[next]!.word, selected, index)) next += 1;
    if (next <= limit) cursor = next;
    else if (++missing > allowed) return null;
  }
  const matched = selected.length - missing;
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

/**
 * The lines `text` came from in `source`. A passage repeated with nothing to tell the places
 * apart covers them all; null when the source does not hold it, as for text a script wrote.
 */
export function citedWordLines(input: {
  readonly source: readonly SourceWord[];
  readonly text: string;
  readonly context: CitedTextContext | null;
}): LineRange | null {
  const selected = words(input.text);
  const { source } = input;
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
  if (candidates.length === 0) return null;
  const cost = candidates.reduce((least, candidate) => Math.min(least, candidate.cost), Infinity);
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
    const best = scored.reduce((most, { score }) => Math.max(most, score), 0);
    closest = scored.filter(({ score }) => score === best).map(({ candidate }) => candidate);
  }
  return {
    startLine: closest.reduce(
      (first, candidate) => Math.min(first, source[candidate.first]!.line),
      Infinity,
    ),
    endLine: closest.reduce((last, candidate) => Math.max(last, source[candidate.last]!.line), 0),
  };
}

/** The lines of `lines` that hold anything, counted from `firstLine`. */
export function contentLines(lines: readonly string[], firstLine: number): LineRange {
  const first = lines.findIndex((line) => line.trim() !== "");
  const last = lines.findLastIndex((line) => line.trim() !== "");
  return first === -1
    ? { startLine: firstLine, endLine: firstLine + Math.max(0, lines.length - 1) }
    : { startLine: firstLine + first, endLine: firstLine + last };
}

export function splitSourceLines(source: string): string[] {
  return source.split(LINE_BREAK);
}

/** Where a passage selected in a rendered HTML page sits in its source; the whole file if unknown. */
export function citedHtmlLines(input: {
  readonly source: string;
  readonly text: string;
  readonly context: CitedTextContext | null;
}): LineRange {
  return (
    citedWordLines({
      source: htmlSourceWords(input.source),
      text: input.text,
      context: input.context,
    }) ?? contentLines(splitSourceLines(input.source), 1)
  );
}
