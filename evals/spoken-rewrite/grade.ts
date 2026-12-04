import type { SpokenRewriteCase } from "./cases.ts";

const MARKDOWN = [
  { name: "code fence", pattern: /```/ },
  { name: "inline code", pattern: /`/ },
  { name: "heading", pattern: /^\s*#{1,6}\s/m },
  { name: "list marker", pattern: /^\s*(?:[-*+]|\d+[.)])\s/m },
  { name: "bold or italic", pattern: /\*\*|__|(?:^|\s)\*\S/ },
  { name: "table", pattern: /\|.*\|/ },
  { name: "link", pattern: /\]\(|https?:\/\// },
] as const;
// A path of two or more folders, and a hash of seven or more hex digits with a letter and a digit.
const PATH = /\b[\w.-]+\/[\w.-]+\/[\w./-]+/;
const HASH = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/i;
const BRACKETED = /\[([^\]]*)\]/g;
// A cue followed by a stop or the line's end shapes no words; an ellipsis before words is a pause.
const TRAILING_CUE = /\[[^\]]*\]\s*(?:$|[!?,;:]|\.(?!\.))/m;

const words = (text: string) => text.split(/\s+/).filter((word) => /\w/.test(word)).length;

/** The message's prose: what is left once code, tables and link targets are taken out. */
export function proseWords(markdown: string): number {
  return words(
    markdown
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`[^`]*`/g, " ")
      .replace(/^\s*\|.*\|\s*$/gm, " ")
      .replace(/\]\([^)]*\)/g, "]"),
  );
}

/**
 * The rules a reply breaks that a program can check. Meaning, order and delivery are graded by a
 * person against each case's rubric.
 */
export function gradeSpokenRewrite(
  fixture: Pick<SpokenRewriteCase, "markdown" | "keep" | "forbid" | "maxCues">,
  text: string,
  cues: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const failures: string[] = [];
  if (text.trim().length === 0) return ["empty reply"];
  for (const { name, pattern } of MARKDOWN) {
    if (pattern.test(text)) failures.push(`markdown: ${name}`);
  }
  if (PATH.test(text)) failures.push("reads a file path");
  if (HASH.test(text)) failures.push("reads a hash");
  const bracketed = [...text.matchAll(BRACKETED)].map((match) => match[1]!.trim());
  for (const word of bracketed) {
    if (!cues.includes(word)) failures.push(`undeclared cue [${word}]`);
  }
  if (TRAILING_CUE.test(text)) failures.push("a cue shapes no words");
  if (fixture.maxCues !== undefined && bracketed.length > fixture.maxCues) {
    failures.push(`${bracketed.length} cues, at most ${fixture.maxCues}`);
  }
  const lower = text.toLowerCase();
  for (const kept of fixture.keep) {
    const spellings = typeof kept === "string" ? [kept] : kept;
    if (!spellings.some((spelling) => lower.includes(spelling.toLowerCase()))) {
      failures.push(`lost "${spellings[0]}"`);
    }
  }
  for (const forbidden of fixture.forbid) {
    if (lower.includes(forbidden.toLowerCase())) failures.push(`contains "${forbidden}"`);
  }
  // "About as many words as the original prose, never more", with room for a short description
  // of what code or a table holds.
  const limit = Math.ceil(proseWords(fixture.markdown) * 1.5) + 20;
  const spoken = words(text.replace(BRACKETED, " "));
  if (spoken > limit) failures.push(`${spoken} words, over ${limit}`);
  return failures;
}
