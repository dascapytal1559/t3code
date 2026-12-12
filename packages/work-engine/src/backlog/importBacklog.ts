import { WORK_TASK_KINDS, type WorkTaskKind } from "@t3tools/contracts/work";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import { WorkRefused } from "../commands.ts";
import type { CommandContext, CommandResult } from "../tasks.ts";
import {
  type DecisionRow,
  type LinkRow,
  type TaskRow,
  WAIT_OF_HOLD_KIND,
  type WaitRow,
} from "../model.ts";
import {
  ARCHIVE_HEADER,
  ARCHIVE_PREAMBLE,
  BACKLOG_PREAMBLE,
  BACKLOG_SECTIONS,
  type BacklogItem,
  DONE_KEEP,
  type ParsedItem,
  parseDocument,
  renderItem,
} from "./grammar.ts";
import {
  decodeReason,
  keyLine,
  newQuestionLine,
  originLine,
  PARKED,
  parkedLine,
  parseBody,
  setLine,
  snoozedLine,
} from "./holdRecords.ts";
import { backlogItem, type BodyPlanEntry, type TagHint } from "./render.ts";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export interface LayoutRow {
  readonly task_id: number;
  readonly source: "backlog" | "archive";
  readonly archive_section: number | null;
  readonly archived_on: string | null;
  readonly trailing_blank: number;
  readonly tag: TagHint | null;
  readonly body: ReadonlyArray<BodyPlanEntry> | null;
}

export interface ImportReport {
  readonly tasks: { readonly in_flight: number; readonly queued: number; readonly done: number };
  readonly decisions: { readonly open: number; readonly answered: number; readonly closed: number };
  readonly waits: Record<string, number>;
  readonly links: number;
  /** Links whose target is in neither file. */
  readonly linksToNowhere: ReadonlyArray<string>;
  /** Items whose notes are kept whole as text, because their hold lines did not read back exactly. */
  readonly keptAsText: ReadonlyArray<string>;
  /** Answers whose digest did not match, so where they end is a best reading. */
  readonly unverifiedAnswers: number;
  /** Text the record cannot give back exactly. */
  readonly unkept: ReadonlyArray<string>;
  /** Items the record cannot hold at all; any of these stops the import. */
  readonly refused: ReadonlyArray<string>;
}

export interface ImportPlan {
  readonly tasks: ReadonlyArray<TaskRow>;
  readonly links: ReadonlyArray<LinkRow>;
  readonly decisions: ReadonlyArray<DecisionRow>;
  readonly waits: ReadonlyArray<WaitRow>;
  readonly layouts: ReadonlyArray<LayoutRow>;
  readonly report: ImportReport;
}

// The old format never held these two: each needs facts an item line has no place for.
const KINDS = new Set<string>(
  WORK_TASK_KINDS.filter((kind) => kind !== "experiment" && kind !== "review"),
);
const sameLines = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
  left.length === right.length && left.every((line, index) => line === right[index]);

const blankDecision = (id: number, taskId: number): Mutable<DecisionRow> => ({
  id,
  task_id: taskId,
  state: "open",
  question: null,
  asked_at: null,
  origin: null,
  status_key: null,
  status_key_task: null,
  new_question: null,
  put_off_at: null,
  defer_until: null,
  answer_kind: null,
  answer: null,
  selected: null,
  answered_at: null,
  digest: null,
  mode: null,
  recorded_by: null,
  closed_at: null,
});

const blankWait = (id: number, taskId: number, kind: WaitRow["kind"]): Mutable<WaitRow> => ({
  id,
  task_id: taskId,
  kind,
  reason: null,
  until: null,
  set_at: null,
  parked_at: null,
  words: null,
  cleared_at: null,
});

interface Placement {
  readonly source: "backlog" | "archive";
  readonly archiveSection: number | null;
  readonly archivedOn: string | null;
}

interface PlannedItem {
  readonly task: TaskRow;
  readonly decisions: Array<Mutable<DecisionRow>>;
  readonly waits: Array<Mutable<WaitRow>>;
  readonly layout: LayoutRow;
  readonly unverified: number;
}

/**
 * One item as rows. With `readNotes` false its notes stay whole as text and only its tags are
 * typed, which is what an item falls back to when its hold lines do not read back exactly.
 */
const planItem = (
  { item, trailingBlank }: ParsedItem,
  place: Placement,
  ids: { task: number; decision: number; wait: number },
  at: string,
  readNotes: boolean,
): PlannedItem => {
  const taskId = ++ids.task;
  const done = item.state === "done";
  const ended = done ? (item.closed ?? at) : null;
  const decisions: Array<Mutable<DecisionRow>> = [];
  const waits: Array<Mutable<WaitRow>> = [];
  const newDecision = () => {
    const row = blankDecision(++ids.decision, taskId);
    decisions.push(row);
    return row;
  };
  const newWait = (kind: WaitRow["kind"]) => {
    const row = blankWait(++ids.wait, taskId, kind);
    row.cleared_at = ended;
    waits.push(row);
    return row;
  };
  const segments = readNotes
    ? parseBody(item.body)
    : item.body.length === 0
      ? []
      : [{ type: "notes" as const, lines: item.body }];

  let tag: TagHint | null = null;
  let asked: Mutable<DecisionRow> | undefined;
  let held: Mutable<WaitRow> | undefined;
  if (item.hold !== undefined) {
    const reason = decodeReason(item.hold.reason);
    const kind = item.hold.kind;
    const parkedWork = reason.text.match(PARKED);
    // A parked call keeps its question as the hold and ends its notes with the park.
    const parkedCall =
      kind === "parked" && parkedWork === null && segments.some((part) => part.type === "parked");
    if (kind === "captain" || parkedCall) {
      asked = newDecision();
      asked.question = reason.text;
      asked.defer_until = item.hold.until ?? null;
      if (done) {
        asked.state = "closed";
        asked.closed_at = ended;
      }
      if (parkedCall) held = newWait("parked");
      tag = { row: ["d", asked.id], kind: kind ?? null, from: "question", encoded: reason.encoded };
    } else {
      held = newWait(kind === undefined ? "not-before" : WAIT_OF_HOLD_KIND[kind]);
      held.until = item.hold.until ?? null;
      if (kind === "parked" && parkedWork !== null) {
        held.parked_at = parkedWork[1]!;
        held.words = parkedWork[2]!;
      } else held.reason = reason.text;
      tag = {
        row: ["w", held.id],
        kind: kind ?? null,
        from: kind === "parked" && parkedWork !== null ? "parked" : "reason",
        encoded: reason.encoded,
      };
    }
  }

  // Answers first, so the hold lines below know which question they belong to.
  const answers = new Map<number, readonly [Mutable<DecisionRow>, "none" | "plain" | "enc"]>();
  let unverified = 0;
  let first = true;
  segments.forEach((part, index) => {
    if (part.type !== "resolution") return;
    const { resolution } = part;
    // A finished item that still shows its question was closed by the answer on top of it.
    const answersHold =
      first &&
      done &&
      asked !== undefined &&
      (resolution.question === null || resolution.question.text === asked.question);
    first = false;
    const row = answersHold ? asked! : newDecision();
    row.state = "answered";
    row.closed_at = null;
    row.question = answersHold ? row.question : (resolution.question?.text ?? null);
    row.answer_kind = resolution.kind;
    row.answer = resolution.answer;
    row.selected = resolution.selected;
    row.answered_at = resolution.recordedAt;
    row.digest = resolution.digest;
    row.mode = resolution.mode;
    row.recorded_by = "fm-captain-hold";
    if (!resolution.verified) unverified++;
    answers.set(index, [
      row,
      resolution.question === null ? "none" : resolution.question.encoded ? "enc" : "plain",
    ]);
  });
  const primary = asked ?? [...answers.values()][0]?.[0];

  const notes: Array<string> = [];
  const plan: Array<BodyPlanEntry> = [];
  const keep = (lines: ReadonlyArray<string>) => {
    notes.push(...lines);
    const last = plan[plan.length - 1];
    if (last?.[0] === "n") plan[plan.length - 1] = ["n", last[1] + lines.length];
    else plan.push(["n", lines.length]);
  };
  segments.forEach((part, index) => {
    switch (part.type) {
      case "notes":
        return keep(part.lines);
      case "resolution": {
        const [row, question] = answers.get(index)!;
        return plan.push(["res", row.id, question]);
      }
      case "set":
        if (asked !== undefined) {
          asked.asked_at = part.at;
          return plan.push(["set", "d", asked.id]);
        }
        if (held !== undefined) {
          held.set_at = part.at;
          return plan.push(["set", "w", held.id]);
        }
        return keep([setLine(part.at)]);
      case "parked":
        if (held?.kind === "parked" && asked !== undefined) {
          held.parked_at = part.at;
          held.words = part.words;
          return plan.push(["parked", held.id]);
        }
        return keep([parkedLine(part.at, part.words)]);
      case "origin":
        if (primary === undefined) return keep([originLine(part.origin)]);
        primary.origin = part.origin;
        return plan.push(["origin", primary.id]);
      case "key":
        if (primary === undefined) return keep([keyLine(part.key, part.task)]);
        primary.status_key = part.key;
        primary.status_key_task = part.task;
        return plan.push(["key", primary.id]);
      case "new":
        if (primary === undefined) return keep([newQuestionLine(part.text)]);
        primary.new_question = part.text;
        return plan.push(["new", primary.id]);
      case "snoozed":
        if (primary === undefined) return keep([snoozedLine(part.at)]);
        primary.put_off_at = part.at;
        return plan.push(["snoozed", primary.id]);
    }
  });

  return {
    task: {
      id: taskId,
      slug: item.id,
      title: item.title,
      kind: (item.kind as WorkTaskKind | undefined) ?? null,
      project: item.repo ?? null,
      state: item.state,
      priority: item.priority ?? null,
      rank: taskId,
      notes: notes.join("\n"),
      opened_on: item.created ?? null,
      closed_on: item.closed ?? null,
    },
    decisions,
    waits,
    layout: {
      task_id: taskId,
      source: place.source,
      archive_section: place.archiveSection,
      archived_on: place.archivedOn,
      trailing_blank: trailingBlank,
      tag,
      body: plan,
    },
    unverified,
  };
};

const pendingLinks = (task: TaskRow, item: BacklogItem): Array<LinkRow> =>
  item.deps.map((dep, index) => ({
    id: 0,
    task_id: task.id,
    kind: dep.type,
    target_slug: dep.id,
    target_id: null,
    reason: dep.reason ?? null,
    seq: index + 1,
  }));

/** Reads both files into rows without touching the record, and says what would not survive. */
export const planImport = (backlog: string, archive: string, at: string): ImportPlan => {
  const unkept: Array<string> = [];
  const refused: Array<string> = [];
  const keptAsText: Array<string> = [];
  const tasks: Array<TaskRow> = [];
  const links: Array<LinkRow> = [];
  const decisions: Array<DecisionRow> = [];
  const waits: Array<WaitRow> = [];
  const layouts: Array<LayoutRow> = [];
  const ids = { task: 0, decision: 0, wait: 0 };
  let unverifiedAnswers = 0;

  const add = (parsed: ParsedItem, place: Placement) => {
    const { item } = parsed;
    if (item.kind !== undefined && !KINDS.has(item.kind)) {
      return void refused.push(`${item.id}: kind "${item.kind}" is not one the record knows`);
    }
    if (item.body.some((line) => line.includes("tasks-axi:public-followup"))) {
      return void refused.push(`${item.id}: public follow-ups have no place in the record`);
    }
    // The export archives finished backlog items under their closing date.
    if (place.source === "backlog" && item.state === "done" && item.closed === undefined) {
      return void refused.push(`${item.id}: a finished item with no closing date`);
    }
    const before = { ...ids };
    let planned = planItem(parsed, place, ids, at, true);
    let rendered = renderItem(
      backlogItem({ ...planned, links: pendingLinks(planned.task, item) }, planned.layout),
      parsed.trailingBlank,
    );
    if (!sameLines(rendered, parsed.raw) && rendered[0] === parsed.raw[0]) {
      Object.assign(ids, before);
      planned = planItem(parsed, place, ids, at, false);
      rendered = renderItem(
        backlogItem({ ...planned, links: pendingLinks(planned.task, item) }, planned.layout),
        parsed.trailingBlank,
      );
      keptAsText.push(item.id);
    }
    if (!sameLines(rendered, parsed.raw)) {
      Object.assign(ids, before);
      return void refused.push(`${item.id}: its line is not in the backlog tool's standard layout`);
    }
    tasks.push(planned.task);
    links.push(...pendingLinks(planned.task, item));
    decisions.push(...planned.decisions);
    waits.push(...planned.waits);
    layouts.push(planned.layout);
    unverifiedAnswers += planned.unverified;
  };

  // Oldest first, so a task's number rises with how recently it was worked on.
  const archived = parseDocument(archive, (header) =>
    ARCHIVE_HEADER.test(header) ? "done" : undefined,
  );
  if (archive !== "" && !sameLines(archived.preamble, ARCHIVE_PREAMBLE)) {
    unkept.push(`done-archive.md: ${archived.preamble.length} lines before the first section`);
  }
  if (archive !== "" && !archived.finalNewline) unkept.push("done-archive.md: no final newline");
  archived.sections.forEach((section, index) => {
    const archivedOn = section.header.match(ARCHIVE_HEADER)?.[1];
    if (archivedOn === undefined) {
      unkept.push(
        `done-archive.md: section "${section.header}" and its ${section.stray.length} lines`,
      );
      return;
    }
    if (section.stray.length > 0 || section.items.length === 0) {
      unkept.push(`done-archive.md: ${section.stray.length} loose lines under "${section.header}"`);
    }
    for (const parsed of section.items) {
      add(parsed, { source: "archive", archiveSection: index + 1, archivedOn });
    }
  });

  const document = parseDocument(
    backlog,
    (header) => BACKLOG_SECTIONS.find(([known]) => known === header)?.[1],
  );
  if (!sameLines(document.preamble, BACKLOG_PREAMBLE)) {
    unkept.push(`backlog.md: the ${document.preamble.length} lines before the first section`);
  }
  if (!document.finalNewline) unkept.push("backlog.md: no final newline");
  const headers = document.sections.map((section) => section.header);
  if (
    !sameLines(
      headers,
      BACKLOG_SECTIONS.map(([header]) => header),
    )
  ) {
    unkept.push(
      `backlog.md: its sections are ${headers.join(", ") || "missing"}, not In flight, Queued, Done`,
    );
  }
  for (const state of ["done", "in_flight", "queued"] as const) {
    const header = BACKLOG_SECTIONS.find(([, known]) => known === state)![0];
    for (const section of document.sections.filter((candidate) => candidate.header === header)) {
      const empty = section.items.length === 0 && sameLines(section.stray, [""]);
      if (section.stray.length > 0 && !empty) {
        unkept.push(`backlog.md: ${section.stray.length} loose lines under "${header}"`);
      }
      for (const parsed of section.items) {
        add(parsed, { source: "backlog", archiveSection: null, archivedOn: null });
      }
    }
  }
  const doneHeader = BACKLOG_SECTIONS.find(([, known]) => known === "done")![0];
  const finished = document.sections
    .filter((section) => section.header === doneHeader)
    .reduce((sum, section) => sum + section.items.length, 0);
  if (finished > DONE_KEEP) {
    unkept.push(
      `backlog.md: ${finished} finished items, and the export keeps only the newest ${DONE_KEEP} there`,
    );
  }
  for (const section of document.sections) {
    if (!BACKLOG_SECTIONS.some(([known]) => known === section.header)) {
      unkept.push(`backlog.md: section "${section.header}" and its ${section.stray.length} lines`);
    }
  }

  // A link means the open task of that name, else the one closed last.
  const target = new Map<string, TaskRow>();
  for (const task of tasks) {
    const known = target.get(task.slug);
    if (known === undefined || known.state === "done") target.set(task.slug, task);
  }
  const open = new Set<string>();
  for (const task of tasks) {
    if (task.state === "done") continue;
    if (open.has(task.slug)) refused.push(`${task.slug}: two open items share this id`);
    open.add(task.slug);
  }
  const linksToNowhere: Array<string> = [];
  const resolved = links.map((link, index) => {
    const found = target.get(link.target_slug);
    const source = tasks[link.task_id - 1]!;
    if (found === undefined || found.id === source.id) {
      linksToNowhere.push(`${source.slug} ${link.kind} ${link.target_slug}`);
    }
    return {
      ...link,
      id: index + 1,
      target_id: found?.id === source.id ? null : (found?.id ?? null),
    };
  });

  const count = <Row>(rows: ReadonlyArray<Row>, key: (row: Row) => string) => {
    const counts: Record<string, number> = {};
    for (const row of rows) counts[key(row)] = (counts[key(row)] ?? 0) + 1;
    return counts;
  };
  const byState = count(tasks, (task) => task.state);
  const byDecision = count(decisions, (decision) => decision.state);
  return {
    tasks,
    links: resolved,
    decisions,
    waits,
    layouts,
    report: {
      tasks: {
        in_flight: byState.in_flight ?? 0,
        queued: byState.queued ?? 0,
        done: byState.done ?? 0,
      },
      decisions: {
        open: byDecision.open ?? 0,
        answered: byDecision.answered ?? 0,
        closed: byDecision.closed ?? 0,
      },
      waits: count(waits, (wait) => wait.kind),
      links: resolved.length,
      linksToNowhere,
      keptAsText,
      unverifiedAnswers,
      unkept,
      refused,
    },
  };
};

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const few = (items: ReadonlyArray<string>) =>
  items.slice(0, 8).join("; ") + (items.length > 8 ? `; and ${items.length - 8} more` : "");

export const importBacklog = Effect.fnUntraced(function* (
  ctx: CommandContext,
  command: {
    readonly backlog: string;
    readonly archive: string;
    readonly replace?: boolean | undefined;
    readonly allowLoss?: boolean | undefined;
  },
): Effect.fn.Return<CommandResult, WorkRefused | SqlError.SqlError> {
  const { sql } = ctx;
  const existing = yield* sql`SELECT 1 FROM tasks LIMIT 1`;
  if (existing.length > 0) {
    if (command.replace !== true) {
      return yield* new WorkRefused({
        rule: "record-not-empty",
        detail:
          "The record already holds tasks. Import into an empty record, or pass replace to wipe a trial import first.",
      });
    }
    const used = yield* sql`
      SELECT 1 FROM events WHERE command NOT IN ('record.import', 'record.check') LIMIT 1
    `;
    if (used.length > 0) {
      return yield* new WorkRefused({
        rule: "record-in-use",
        detail:
          "The record has been changed since it was imported, so it cannot be replaced. Export it instead.",
      });
    }
    yield* sql`DELETE FROM requests`;
    yield* sql`DELETE FROM tasks`;
    yield* sql`DELETE FROM projects`;
  }

  const plan = planImport(command.backlog, command.archive, ctx.at);
  if (plan.report.refused.length > 0) {
    return yield* new WorkRefused({
      rule: "cannot-hold",
      detail: `The record cannot hold ${plan.report.refused.length} items, so nothing was imported: ${few(plan.report.refused)}.`,
    });
  }
  if (plan.report.unkept.length > 0 && command.allowLoss !== true) {
    return yield* new WorkRefused({
      rule: "would-not-round-trip",
      detail: `The export could not give this text back exactly, so nothing was imported: ${few(plan.report.unkept)}. Pass allowLoss to import anyway.`,
    });
  }

  const insert = Effect.fnUntraced(function* <Row extends object>(
    table: string,
    rows: ReadonlyArray<Row>,
  ) {
    for (const chunk of Arr.chunksOf(rows as ReadonlyArray<Record<string, unknown>>, 200)) {
      yield* sql`INSERT INTO ${sql(table)} ${sql.insert(chunk)}`;
    }
  });
  const projects = [...new Set(plan.tasks.flatMap((task) => task.project ?? []))];
  yield* insert(
    "projects",
    projects.map((key) => ({ key, created_at: ctx.at })),
  );
  yield* insert("tasks", plan.tasks);
  yield* insert("links", plan.links);
  yield* insert("waits", plan.waits);
  yield* insert("decisions", plan.decisions);
  const layouts = yield* Effect.forEach(plan.layouts, (layout) =>
    Effect.all({ tag: encodeJson(layout.tag), body: encodeJson(layout.body) }).pipe(
      Effect.map(({ tag, body }) => ({ ...layout, tag: layout.tag === null ? null : tag, body })),
      Effect.orDie,
    ),
  );
  yield* insert("import_layout", layouts);
  return { ...plan.report };
});
