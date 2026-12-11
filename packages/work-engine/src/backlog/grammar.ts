/**
 * The Markdown backlog format FirstMate's backlog tool (tasks-axi 0.2.6) reads and writes,
 * kept here only for the one-time import and the export that is the way back.
 */
import type { LinkKind } from "../model.ts";

const ID_CHARS = "[A-Za-z0-9][A-Za-z0-9._-]*";
export const SLUG_PATTERN = new RegExp(`^${ID_CHARS}$`);
const OPEN_BULLET = new RegExp(`^- \\[ \\] (${ID_CHARS}) - (.*)$`);
const LEGACY_IN_FLIGHT_BULLET = new RegExp(`^- \\*\\*(${ID_CHARS})\\*\\* - (.*)$`);
const DONE_BULLET = new RegExp(`^- \\[x\\] (${ID_CHARS}) - (.*)$`);

const DATE = "\\d{4}-\\d{2}-\\d{2}";
export const DATE_PATTERN = new RegExp(`^${DATE}$`);
const DEP_MARKER = "(?:blocked-by|parent|discovered-from)";
const TAIL_DEP = new RegExp(
  `\\s*(${DEP_MARKER}):\\s*(${ID_CHARS})(?:\\s+-\\s+((?:(?!\\s+${DEP_MARKER}:\\s).)+?))?\\s*$`,
);
const TAIL_REPO = /\s*\((?:[^()]*\+\s*)?repo:\s*([^)]+)\)\s*$/;
const TAIL_KIND = /\s*\(kind:\s*([^)]+)\)\s*$/;
const TAIL_PRIORITY = /\s*\(priority:\s*([0-4])\)\s*$/;
const TAIL_SINCE = new RegExp(`\\s*\\(since\\s+(${DATE})\\)\\s*$`);
const TAIL_CLOSED = new RegExp(`\\s*\\((?:merged|reported|done|closed)\\s+(${DATE})\\)\\s*$`);
const TAIL_HOLD = /\s*\(hold:\s*([^()]+)\)\s*$/;
const TAIL_HOLD_KIND = /\s*\(hold-kind:\s*(captain|external|load|parked|future)\)\s*$/;
const TAIL_HOLD_UNTIL = new RegExp(`\\s*\\(hold-until:\\s*(${DATE})\\)\\s*$`);

const LEADING_KIND = [
  [/^PERSISTENT SECONDMATE\b/, "secondmate"],
  [/^SHIP\b/, "ship"],
  [/^SCOUT\b/, "scout"],
  [/^DOCS-ONLY\b/, "docs"],
] as const;

/** The kind a leading word of the title implies, which the old format then leaves untagged. */
export const leadingKind = (title: string): string | undefined =>
  LEADING_KIND.find(([pattern]) => pattern.test(title))?.[1];

const HOST_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const SEGMENT = "[A-Za-z0-9._-]+";
const PR_URL = new RegExp(
  `^https://(${HOST_LABEL}(?:\\.${HOST_LABEL})*)/(${SEGMENT})/(${SEGMENT})/(pull|pulls)/([1-9][0-9]*)$`,
);
const REPORT_LINK = /\bdata\/\S+?\/report\.md\b/;
const GENERIC_URL = /https?:\/\/\S+/g;

// GitHub's route is /pull/, a Forgejo host's is /pulls/; nothing else is a pull request link.
const isPullRequestUrl = (url: string): boolean => {
  const match = PR_URL.exec(url);
  if (match === null) return false;
  const [, host, owner, repo, route] = match;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  return route === "pull" ? host === "github.com" : host !== "github.com";
};

/** The word a closed item's date carries, derived from the links in its title. */
export const closureVerb = (title: string): "merged" | "reported" | "done" => {
  for (const match of title.matchAll(GENERIC_URL)) {
    if (isPullRequestUrl(match[0].replace(/[).,;]+$/, ""))) return "merged";
  }
  return REPORT_LINK.test(title) ? "reported" : "done";
};

export type BacklogHoldKind = "captain" | "external" | "load" | "parked" | "future";

export interface BacklogDep {
  readonly type: LinkKind;
  readonly id: string;
  readonly reason?: string;
}

export interface BacklogHold {
  readonly reason: string;
  readonly kind?: BacklogHoldKind;
  readonly until?: string;
}

export interface BacklogTags {
  readonly title: string;
  readonly kind?: string;
  readonly repo?: string;
  readonly deps: ReadonlyArray<BacklogDep>;
  readonly created?: string;
  readonly closed?: string;
  readonly priority?: number;
  readonly hold?: BacklogHold;
}

/** Pulls the tags off the end of an item line; the rest is the title. */
export const extractTags = (rest: string): BacklogTags => {
  const deps: Array<BacklogDep> = [];
  let repo: string | undefined;
  let kindTag: string | undefined;
  let created: string | undefined;
  let closed: string | undefined;
  let priority: number | undefined;
  let holdReason: string | undefined;
  let holdKind: BacklogHoldKind | undefined;
  let holdUntil: string | undefined;
  let title = rest;
  for (;;) {
    let match = title.match(TAIL_DEP);
    if (match) {
      deps.unshift({
        type: match[1] as LinkKind,
        id: match[2]!,
        ...(match[3] !== undefined ? { reason: match[3] } : {}),
      });
    } else if ((match = title.match(TAIL_REPO))) {
      repo ??= match[1]!.trim();
    } else if ((match = title.match(TAIL_KIND))) {
      kindTag ??= match[1]!.trim();
    } else if ((match = title.match(TAIL_PRIORITY))) {
      priority ??= Number(match[1]);
    } else if ((match = title.match(TAIL_SINCE))) {
      created ??= match[1];
    } else if ((match = title.match(TAIL_CLOSED))) {
      closed ??= match[1];
    } else if ((match = title.match(TAIL_HOLD_UNTIL))) {
      holdUntil ??= match[1];
    } else if ((match = title.match(TAIL_HOLD_KIND))) {
      holdKind ??= match[1] as BacklogHoldKind;
    } else if ((match = title.match(TAIL_HOLD))) {
      holdReason ??= match[1]!.trim();
    } else {
      break;
    }
    title = title.slice(0, match.index);
  }
  title = title.trim();
  const kind = kindTag ?? leadingKind(title);
  return {
    title,
    deps,
    ...(kind !== undefined ? { kind } : {}),
    ...(repo !== undefined ? { repo } : {}),
    ...(created !== undefined ? { created } : {}),
    ...(closed !== undefined ? { closed } : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(holdReason !== undefined
      ? {
          hold: {
            reason: holdReason,
            ...(holdKind !== undefined ? { kind: holdKind } : {}),
            ...(holdUntil !== undefined ? { until: holdUntil } : {}),
          },
        }
      : {}),
  };
};

export interface BacklogItem extends BacklogTags {
  readonly id: string;
  readonly state: "in_flight" | "queued" | "done";
  /** Body lines without their two-space indent; blank lines are "". */
  readonly body: ReadonlyArray<string>;
}

/** The single item line, tags in the old tool's fixed order. */
export const renderItemLine = (item: Omit<BacklogItem, "body">): string => {
  const parts = [item.title.trim()];
  for (const dep of item.deps) if (!dep.reason) parts.push(`${dep.type}: ${dep.id}`);
  if (item.repo) parts.push(`(repo: ${item.repo})`);
  if (item.kind && leadingKind(item.title) !== item.kind) parts.push(`(kind: ${item.kind})`);
  if (item.priority !== undefined) parts.push(`(priority: ${item.priority})`);
  if (item.state !== "done" && item.created) parts.push(`(since ${item.created})`);
  if (item.state === "done" && item.closed) {
    parts.push(`(${closureVerb(item.title)} ${item.closed})`);
  }
  if (item.hold) {
    parts.push(`(hold: ${item.hold.reason})`);
    if (item.hold.kind) parts.push(`(hold-kind: ${item.hold.kind})`);
    if (item.hold.until) parts.push(`(hold-until: ${item.hold.until})`);
  }
  for (const dep of item.deps) if (dep.reason) parts.push(`${dep.type}: ${dep.id} - ${dep.reason}`);
  const prefix = item.state === "done" ? `- [x] ${item.id} - ` : `- [ ] ${item.id} - `;
  return prefix + parts.filter((part) => part.length > 0).join(" ");
};

export const renderItem = (item: BacklogItem, trailingBlank: number): Array<string> => [
  renderItemLine(item),
  ...item.body.map((line) => (line === "" ? "" : `  ${line}`)),
  ...Array.from({ length: trailingBlank }, () => ""),
];

export interface ParsedItem {
  readonly item: BacklogItem;
  readonly trailingBlank: number;
  /** The item exactly as the file had it. */
  readonly raw: ReadonlyArray<string>;
}

export interface ParsedSection {
  readonly header: string;
  readonly items: ReadonlyArray<ParsedItem>;
  /** Lines that belong to no item, which the record cannot keep. */
  readonly stray: ReadonlyArray<string>;
}

export interface ParsedDocument {
  readonly finalNewline: boolean;
  readonly preamble: ReadonlyArray<string>;
  readonly sections: ReadonlyArray<ParsedSection>;
}

const bullet = (line: string, state: BacklogItem["state"]) => {
  const match =
    state === "done"
      ? line.match(DONE_BULLET)
      : (line.match(OPEN_BULLET) ??
        (state === "in_flight" ? line.match(LEGACY_IN_FLIGHT_BULLET) : null));
  return match ? { id: match[1]!, rest: match[2]! } : undefined;
};

const parseSection = (
  header: string,
  lines: ReadonlyArray<string>,
  state: BacklogItem["state"] | undefined,
): ParsedSection => {
  const items: Array<ParsedItem> = [];
  const stray: Array<string> = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const head = state === undefined ? undefined : bullet(line, state);
    if (head === undefined || state === undefined) {
      stray.push(line);
      continue;
    }
    const raw = [line];
    const body: Array<string> = [];
    while (index + 1 < lines.length) {
      const next = lines[index + 1]!;
      if (next.trim().length === 0) body.push("");
      else if (next.startsWith("  ")) body.push(next.slice(2));
      else break;
      raw.push(next);
      index++;
    }
    let end = body.length;
    while (end > 0 && body[end - 1] === "") end--;
    items.push({
      item: { id: head.id, state, ...extractTags(head.rest), body: body.slice(0, end) },
      trailingBlank: body.length - end,
      raw,
    });
  }
  return { header, items, stray };
};

/** `sectionState` maps a `## ` header line to the state its items are in, if it has items. */
export const parseDocument = (
  source: string,
  sectionState: (header: string) => BacklogItem["state"] | undefined,
): ParsedDocument => {
  if (source === "") return { finalNewline: false, preamble: [], sections: [] };
  const finalNewline = source.endsWith("\n");
  const lines = (finalNewline ? source.slice(0, -1) : source).split("\n");
  const preamble: Array<string> = [];
  const sections: Array<ParsedSection> = [];
  let header: string | undefined;
  let buffer: Array<string> = [];
  const close = () => {
    if (header !== undefined) sections.push(parseSection(header, buffer, sectionState(header)));
    buffer = [];
  };
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      close();
      header = line;
    } else if (header === undefined) preamble.push(line);
    else buffer.push(line);
  }
  close();
  return { finalNewline, preamble, sections };
};

export const BACKLOG_PREAMBLE = ["# Backlog", ""];
export const ARCHIVE_PREAMBLE = [""];
export const BACKLOG_SECTIONS = [
  ["## In flight", "in_flight"],
  ["## Queued", "queued"],
  ["## Done", "done"],
] as const;
export const ARCHIVE_HEADER = new RegExp(`^## Archived (${DATE})$`);
/** How many finished items the old tool keeps in the backlog before archiving them. */
export const DONE_KEEP = 10;
