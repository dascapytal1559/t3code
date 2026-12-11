/** One item of the Markdown backlog, written from the record's rows. */
import type { DecisionRow, LinkRow, TaskRow, WaitRow } from "../model.ts";
import { HOLD_KIND_OF_WAIT } from "../model.ts";
import { type BacklogHold, type BacklogHoldKind, type BacklogItem } from "./grammar.ts";
import {
  encodeReason,
  keyLine,
  newQuestionLine,
  originLine,
  parkedLine,
  resolutionLines,
  setLine,
  snoozedLine,
} from "./holdRecords.ts";

/** How an imported item showed its hold, where the standard form would differ. */
export interface TagHint {
  readonly row: readonly ["d" | "w", number];
  readonly kind: BacklogHoldKind | null;
  readonly from: "question" | "reason" | "parked";
  readonly encoded: boolean;
}

/** Where each hold line sat among an imported item's notes. */
export type BodyPlanEntry =
  | readonly ["n", number]
  | readonly ["res", number, "none" | "plain" | "enc"]
  | readonly ["set", "d" | "w", number]
  | readonly ["origin" | "key" | "new" | "snoozed", number]
  | readonly ["parked", number];

export interface ItemRows {
  readonly task: TaskRow;
  readonly links: ReadonlyArray<LinkRow>;
  readonly decisions: ReadonlyArray<DecisionRow>;
  readonly waits: ReadonlyArray<WaitRow>;
}

const parkedReason = (wait: WaitRow) =>
  wait.parked_at !== null && wait.words !== null ? parkedLine(wait.parked_at, wait.words) : null;

const hintedHold = (rows: ItemRows, hint: TagHint): BacklogHold | undefined => {
  const [table, id] = hint.row;
  const decision = table === "d" ? rows.decisions.find((row) => row.id === id) : undefined;
  const wait = table === "w" ? rows.waits.find((row) => row.id === id) : undefined;
  const text =
    hint.from === "question"
      ? decision?.question
      : hint.from === "parked"
        ? wait && parkedReason(wait)
        : wait?.reason;
  if (text === undefined || text === null) return undefined;
  const until = decision?.defer_until ?? wait?.until ?? null;
  return {
    reason: hint.encoded ? encodeReason(text) : text,
    ...(hint.kind !== null ? { kind: hint.kind } : {}),
    ...(until !== null ? { until } : {}),
  };
};

// The old format cannot hold a bracket in a plain reason.
const plainOrEncoded = (text: string) => (/[()]/.test(text) ? encodeReason(text) : text);

/** The hold an open task shows when nothing says how it was once written. */
const standardHold = (rows: ItemRows): BacklogHold | undefined => {
  if (rows.task.state === "done") return undefined;
  const active = rows.waits.filter((wait) => wait.cleared_at === null);
  const open = rows.decisions.find((decision) => decision.state === "open");
  const parked = active.find((wait) => wait.kind === "parked");
  if (parked !== undefined) {
    const text = open?.question ?? parkedReason(parked) ?? parked.reason ?? "parked";
    return { reason: encodeReason(text), kind: "parked" };
  }
  if (open !== undefined) {
    return {
      reason: encodeReason(open.question ?? "-"),
      kind: "captain",
      ...(open.defer_until !== null ? { until: open.defer_until } : {}),
    };
  }
  for (const kind of ["not-before", "external", "no-room"] as const) {
    const wait = active.find((row) => row.kind === kind);
    if (wait === undefined) continue;
    return {
      reason: plainOrEncoded(wait.reason ?? kind),
      kind: HOLD_KIND_OF_WAIT[kind],
      ...(wait.until !== null ? { until: wait.until } : {}),
    };
  }
  return undefined;
};

const resolutionOf = (decision: DecisionRow, question: "none" | "plain" | "enc") => ({
  recordedAt: decision.answered_at,
  digest: decision.digest ?? "",
  mode: decision.mode ?? "answered",
  question:
    question === "none" || decision.question === null
      ? null
      : { text: decision.question, encoded: question === "enc" },
  kind: decision.answer_kind ?? "words",
  answer: decision.answer ?? "",
  selected: decision.selected,
});

const plannedBody = (
  rows: ItemRows,
  plan: ReadonlyArray<BodyPlanEntry>,
): Array<string> | undefined => {
  // Notes that are one blank line are stored as "", the same as no notes; the plan tells them apart.
  const expected = plan.reduce((sum, entry) => (entry[0] === "n" ? sum + entry[1] : sum), 0);
  const notes = expected === 0 ? [] : rows.task.notes.split("\n");
  const decision = (id: number) => rows.decisions.find((row) => row.id === id);
  const wait = (id: number) => rows.waits.find((row) => row.id === id);
  const lines: Array<string> = [];
  let taken = 0;
  for (const entry of plan) {
    switch (entry[0]) {
      case "n":
        lines.push(...notes.slice(taken, taken + entry[1]));
        taken += entry[1];
        break;
      case "res": {
        const row = decision(entry[1]);
        if (row?.answer == null) return undefined;
        lines.push(...resolutionLines(resolutionOf(row, entry[2])));
        break;
      }
      case "set": {
        const at = entry[1] === "d" ? decision(entry[2])?.asked_at : wait(entry[2])?.set_at;
        if (at == null) return undefined;
        lines.push(setLine(at));
        break;
      }
      case "parked": {
        const row = wait(entry[1]);
        const line = row && parkedReason(row);
        if (line == null) return undefined;
        lines.push(line);
        break;
      }
      default: {
        const row = decision(entry[1]);
        const line =
          row === undefined
            ? null
            : entry[0] === "origin"
              ? row.origin && originLine(row.origin)
              : entry[0] === "key"
                ? row.status_key &&
                  row.status_key_task &&
                  keyLine(row.status_key, row.status_key_task)
                : entry[0] === "new"
                  ? row.new_question && newQuestionLine(row.new_question)
                  : row.put_off_at && snoozedLine(row.put_off_at);
        if (line == null) return undefined;
        lines.push(line);
      }
    }
  }
  return taken === notes.length && (expected > 0 || rows.task.notes === "") ? lines : undefined;
};

/** The layout FirstMate's scripts write: answers newest first, the open hold's lines, notes, the park. */
const standardBody = (rows: ItemRows): Array<string> => {
  const blocks: Array<Array<string>> = [];
  const answered = rows.decisions
    .filter((decision) => decision.state === "answered")
    .sort((left, right) => right.id - left.id);
  for (const decision of answered) {
    blocks.push(
      resolutionLines(resolutionOf(decision, decision.question === null ? "none" : "enc")),
    );
  }
  const open = rows.decisions.find((decision) => decision.state === "open");
  const active = rows.waits.filter((wait) => wait.cleared_at === null);
  const parked = active.find((wait) => wait.kind === "parked");
  const header: Array<string> = [];
  const setAt = open?.asked_at ?? active.find((wait) => wait.set_at !== null)?.set_at ?? null;
  if (rows.task.state !== "done" && setAt !== null) header.push(setLine(setAt));
  const primary = open ?? answered[0];
  if (primary?.origin) header.push(originLine(primary.origin));
  if (open?.status_key && open.status_key_task) {
    header.push(keyLine(open.status_key, open.status_key_task));
  }
  if (header.length > 0) blocks.push(header);
  if (open?.new_question) blocks.push([newQuestionLine(open.new_question)]);
  if (rows.task.notes !== "") blocks.push(rows.task.notes.split("\n"));
  // Parked work keeps its park in the hold itself; only a parked call ends its notes with it.
  if (parked !== undefined && open !== undefined) {
    const line = parkedReason(parked);
    if (line !== null) blocks.push([line]);
  }
  return blocks.flatMap((block, index) => (index === 0 ? block : ["", ...block]));
};

export const backlogItem = (
  rows: ItemRows,
  hints: { readonly tag: TagHint | null; readonly body: ReadonlyArray<BodyPlanEntry> | null },
): BacklogItem => {
  const { task } = rows;
  const hold = hints.tag === null ? standardHold(rows) : hintedHold(rows, hints.tag);
  const body =
    (hints.body === null ? undefined : plannedBody(rows, hints.body)) ?? standardBody(rows);
  return {
    id: task.slug,
    state: task.state,
    title: task.title,
    deps: [...rows.links]
      .sort((left, right) => left.seq - right.seq)
      .map((link) => ({
        type: link.kind,
        id: link.target_slug,
        ...(link.reason !== null ? { reason: link.reason } : {}),
      })),
    ...(task.kind !== null ? { kind: task.kind } : {}),
    ...(task.project !== null ? { repo: task.project } : {}),
    ...(task.priority !== null ? { priority: task.priority } : {}),
    ...(task.opened_on !== null ? { created: task.opened_on } : {}),
    ...(task.closed_on !== null ? { closed: task.closed_on } : {}),
    ...(hold !== undefined ? { hold } : {}),
    body,
  };
};
