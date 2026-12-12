// oxlint-disable effecttsgo/node-builtin-import -- a synchronous SHA-256, which Web Crypto lacks.
/**
 * The hold and answer lines FirstMate's scripts keep inside an item's notes: read into typed
 * fields by the import, written back by the export.
 */
import * as NodeCrypto from "node:crypto";

import { DECISION_MODES, type DecisionMode } from "../model.ts";

const ENCODED_PREFIX = "fm-hold-v1:";
const utf8 = new TextDecoder("utf-8", { fatal: true });

export const sha256 = (text: string): string =>
  NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");

/** The old format cannot hold `(` or `)` in a reason, so FirstMate stores some as base64. */
export const encodeReason = (text: string): string =>
  ENCODED_PREFIX + Buffer.from(text, "utf8").toString("base64");

export const decodeReason = (
  stored: string,
): { readonly text: string; readonly encoded: boolean } => {
  if (!stored.startsWith(ENCODED_PREFIX)) return { text: stored, encoded: false };
  const payload = stored.slice(ENCODED_PREFIX.length);
  const bytes = Buffer.from(payload, "base64");
  if (bytes.toString("base64") !== payload) return { text: stored, encoded: false };
  try {
    return { text: utf8.decode(bytes), encoded: true };
  } catch {
    return { text: stored, encoded: false };
  }
};

const INSTANT = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z";
const SET = new RegExp(`^Captain hold set: (${INSTANT})$`);
const ORIGIN = /^Captain hold origin: (.+)$/;
const KEY = /^Captain hold key: (\S+) on (\S+)$/;
const NEW_QUESTION = /^Captain hold new question: (.+)$/;
const SNOOZED = new RegExp(`^Captain hold snoozed: (${INSTANT})$`);
export const PARKED = new RegExp(`^Parked: (${INSTANT}): (.*)$`);
/** The one form FirstMate has ever written, which its scripts match exactly. */
const RECORDED_BY = "Resolution recorded by fm-captain-hold.";
const RECORDED_AT = new RegExp(`^Recorded at: (${INSTANT})$`);
const DIGEST = /^Decision digest: ([0-9a-f]{64})$/;
const MODE = new RegExp(`^Resolution mode: (${DECISION_MODES.join("|")})$`);
const QUESTION = /^Question asked: (.+)$/;
const SELECTED = /^Selected answer: (.+)$/;
const ANSWER_MARKER = {
  "Captain decision:": "words",
  "Reconciliation evidence:": "evidence",
} as const;

export interface Resolution {
  readonly recordedAt: string | null;
  readonly digest: string;
  readonly mode: DecisionMode;
  readonly question: { readonly text: string; readonly encoded: boolean } | null;
  readonly kind: "words" | "evidence";
  readonly answer: string;
  readonly selected: string | null;
  /** Whether the digest matched the answer, which fixes where the answer ends. */
  readonly verified: boolean;
}

export type BodySegment =
  | { readonly type: "notes"; readonly lines: ReadonlyArray<string> }
  | { readonly type: "set"; readonly at: string }
  | { readonly type: "origin"; readonly origin: string }
  | { readonly type: "key"; readonly key: string; readonly task: string }
  | { readonly type: "new"; readonly text: string }
  | { readonly type: "snoozed"; readonly at: string }
  | { readonly type: "parked"; readonly at: string; readonly words: string }
  | { readonly type: "resolution"; readonly resolution: Resolution };

const readResolution = (
  lines: ReadonlyArray<string>,
  start: number,
): { readonly resolution: Resolution; readonly next: number } | undefined => {
  if (lines[start] !== RECORDED_BY) return undefined;
  let index = start + 1;
  const recordedAt = lines[index]?.match(RECORDED_AT)?.[1] ?? null;
  if (recordedAt !== null) index++;
  const digest = lines[index++]?.match(DIGEST)?.[1];
  const mode = lines[index++]?.match(MODE)?.[1] as DecisionMode | undefined;
  if (digest === undefined || mode === undefined) return undefined;
  const asked = lines[index]?.match(QUESTION)?.[1];
  if (asked !== undefined) index++;
  if (lines[index++] !== "") return undefined;
  const marker = lines[index++];
  const kind =
    marker === "Captain decision:" || marker === "Reconciliation evidence:"
      ? ANSWER_MARKER[marker]
      : undefined;
  if (kind === undefined || index >= lines.length) return undefined;

  // An answer may hold blank lines, so only its digest says where it ends.
  let end = -1;
  let verified = false;
  for (let candidate = index; candidate < lines.length; candidate++) {
    if (sha256(lines.slice(index, candidate + 1).join("\n")) === digest) {
      end = candidate;
      verified = true;
      break;
    }
  }
  if (!verified) {
    end = index;
    while (end + 1 < lines.length && lines[end + 1] !== "" && !SELECTED.test(lines[end + 1]!)) {
      end++;
    }
    if (lines[index] === "" || SELECTED.test(lines[index]!)) return undefined;
  }
  const selected = lines[end + 1]?.match(SELECTED)?.[1] ?? null;
  return {
    resolution: {
      recordedAt,
      digest,
      mode,
      question: asked === undefined ? null : decodeReason(asked),
      kind,
      answer: lines.slice(index, end + 1).join("\n"),
      selected,
      verified,
    },
    next: end + (selected === null ? 1 : 2),
  };
};

/** Splits notes into free lines and the first of each hold line, in the order they sit. */
export const parseBody = (lines: ReadonlyArray<string>): Array<BodySegment> => {
  const segments: Array<BodySegment> = [];
  let notes: Array<string> = [];
  const seen = new Set<BodySegment["type"]>();
  const push = (segment: BodySegment) => {
    if (notes.length > 0) segments.push({ type: "notes", lines: notes });
    notes = [];
    segments.push(segment);
    seen.add(segment.type);
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const block = readResolution(lines, index);
    if (block !== undefined) {
      push({ type: "resolution", resolution: block.resolution });
      index = block.next - 1;
      continue;
    }
    let match: RegExpMatchArray | null;
    if (!seen.has("set") && (match = line.match(SET))) push({ type: "set", at: match[1]! });
    else if (!seen.has("origin") && (match = line.match(ORIGIN))) {
      push({ type: "origin", origin: match[1]! });
    } else if (!seen.has("key") && (match = line.match(KEY))) {
      push({ type: "key", key: match[1]!, task: match[2]! });
    } else if (!seen.has("new") && (match = line.match(NEW_QUESTION))) {
      push({ type: "new", text: match[1]! });
    } else if (!seen.has("snoozed") && (match = line.match(SNOOZED))) {
      push({ type: "snoozed", at: match[1]! });
    } else if (!seen.has("parked") && (match = line.match(PARKED))) {
      push({ type: "parked", at: match[1]!, words: match[2]! });
    } else notes.push(line);
  }
  if (notes.length > 0) segments.push({ type: "notes", lines: notes });
  return segments;
};

export const setLine = (at: string) => `Captain hold set: ${at}`;
export const originLine = (origin: string) => `Captain hold origin: ${origin}`;
export const keyLine = (key: string, task: string) => `Captain hold key: ${key} on ${task}`;
export const newQuestionLine = (text: string) => `Captain hold new question: ${text}`;
export const snoozedLine = (at: string) => `Captain hold snoozed: ${at}`;
export const parkedLine = (at: string, words: string) => `Parked: ${at}: ${words}`;

export const resolutionLines = (resolution: Omit<Resolution, "verified">): Array<string> => [
  RECORDED_BY,
  ...(resolution.recordedAt === null ? [] : [`Recorded at: ${resolution.recordedAt}`]),
  `Decision digest: ${resolution.digest}`,
  `Resolution mode: ${resolution.mode}`,
  ...(resolution.question === null
    ? []
    : [
        `Question asked: ${resolution.question.encoded ? encodeReason(resolution.question.text) : resolution.question.text}`,
      ]),
  "",
  resolution.kind === "words" ? "Captain decision:" : "Reconciliation evidence:",
  ...resolution.answer.split("\n"),
  ...(resolution.selected === null ? [] : [`Selected answer: ${resolution.selected}`]),
];
