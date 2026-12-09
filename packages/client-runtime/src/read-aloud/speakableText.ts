import type { Link, Nodes, PhrasingContent, RootContent } from "mdast";
import { mFallback, msg, part, plural, type M } from "gt-i18n";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

/** A fenced block this short reads fine aloud (a command, a file name); longer ones are named instead. */
const SPOKEN_CODE_BLOCK_MAX_LENGTH = 80;

const SENTENCE_END = /[.!?:;…]["')\]]*$/;
const URL_LIKE = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+$/i;
const PATH_LIKE = /^[~.]?[\w@.-]*(?:[/\\][\w@.+-]+)+(?::\d+(?::\d+)?)?$/;
/** A line that introduces the sources below it, such as "Sources:" or a "References" heading. */
const SOURCES_LABEL = /^(?:sources?|references?|citations?|further reading)\s*:?$/i;
/** The same label ending a run of text, with the sources it introduces after it. */
const SOURCES_LABEL_AT_END = /\b(?:sources?|references?|citations?|further reading)\s*:\s*$/i;
const SENTENCE_START = /(?:^|[.!?…]["')\]]*)$/;
/** A cited link's label this short names where it comes from, such as "(ABC)"; longer is a title. */
const CITED_NAME_MAX_WORDS = 3;
/** Where in a source, such as "page 4", "pp. 12–14", "section 3.2" or "§ 5". */
const LOCATOR = String.raw`(?:pages?|pp?\.|sections?|sec\.|§|chapters?|ch\.|paragraphs?|para\.|figures?|fig\.|lines?|slides?)\s*\d+(?:\.\d+)*(?:\s*[-\u2013]\s*\d+(?:\.\d+)*)?`;
/** Text that only places cited links: separators, "and", a short note in brackets, or a locator. */
const CITATION_NOTE = new RegExp(
  String.raw`^(?:[\s,;.:&\u2013-]|\band\b|\((?:\s*[\p{L}\p{N}]+[^\p{L}\p{N}()]*){0,3}\)|${LOCATOR})*$`,
  "iu",
);
/** Labels under a country code that a site's name sits beneath, as in abc.net.au or bbc.co.uk. */
const SECOND_LEVEL = new Set(["ac", "asn", "co", "com", "edu", "gov", "govt", "id", "net", "org"]);
/** Australian states, which sit between a site's name and gov.au, as in betterhealth.vic.gov.au. */
const AU_STATES = new Set(["act", "nsw", "nt", "qld", "sa", "tas", "vic", "wa"]);

function endSentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  return SENTENCE_END.test(trimmed) ? trimmed : `${trimmed}.`;
}

function hostOf(url: string): string | null {
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:www\.)?([^/?#:\s]+)/i.exec(url);
  return match?.[1] ?? null;
}

/**
 * The site a web page belongs to, named as a listener would know it: "ABC" for
 * www.abc.net.au/news/…, "Wikipedia" for en.wikipedia.org. Null for anything but a web page.
 */
function siteOf(url: string): string | null {
  if (!/^(?:https?:\/\/|www\.)/i.test(url)) return null;
  const host = hostOf(url)?.toLowerCase();
  if (!host?.includes(".") || /^[\d.]+$/.test(host)) return null;
  const labels = host.split(".");
  let suffix = 1;
  if (labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!)) suffix += 1;
  if (labels.at(-1) === "au" && AU_STATES.has(labels.at(-suffix - 1) ?? "")) suffix += 1;
  const name = labels.at(-suffix - 1);
  if (name === undefined) return host;
  // A name of three letters or fewer is said as letters, as most are: ABC, TGA, BBC.
  return name.length <= 3 ? name.toUpperCase() : name[0]!.toUpperCase() + name.slice(1);
}

function distinctSites(links: ReadonlyArray<Link>): ReadonlyArray<string> {
  return [...new Set(links.flatMap((link) => siteOf(link.url) ?? []))];
}

/** Sources cited in brackets after a claim, said as where they come from: "(from ABC)". */
function citedFrom(sites: ReadonlyArray<string>, resolve: M): string {
  const [first, second] = sites;
  if (second === undefined) {
    return resolve(
      msg({ context: "a source cited in brackets, by the website it comes from" })`from ${{
        site: first,
      }}`,
    );
  }
  return sites.length === 2
    ? resolve(
        msg({ context: "sources cited in brackets, by the websites they come from" })`from ${{
          first,
        }} and ${{ second }}`,
      )
    : resolve(
        msg({ context: "sources cited in brackets, by the websites they come from" })`from ${{
          first,
        }}, ${{ second }} and others`,
      );
}

/** A message's list of sources, said in one sentence naming at most two of their sites. */
function sourcesOnScreen(links: ReadonlyArray<Link>, resolve: M): string {
  const sites = distinctSites(links);
  const [first, second] = sites;
  if (first === undefined) {
    const count = links.length;
    return resolve(
      msg`${plural({ count }, { "=1": "A source is on screen.", other: "Sources are on screen." })}`,
    );
  }
  if (second === undefined) {
    return links.length === 1
      ? resolve(msg`A source from ${{ site: first }} is on screen.`)
      : resolve(msg`Sources from ${{ site: first }} are on screen.`);
  }
  return sites.length === 2
    ? resolve(msg`Sources from ${{ first }} and ${{ second }} are on screen.`)
    : resolve(msg`Sources from ${{ first }}, ${{ second }} and others are on screen.`);
}

function textOf(nodes: ReadonlyArray<PhrasingContent>): string {
  return nodes
    .map((node) => ("value" in node ? node.value : "children" in node ? textOf(node.children) : ""))
    .join("");
}

function linksIn(node: Nodes): ReadonlyArray<Link> {
  if (node.type === "link") return [node];
  return "children" in node ? node.children.flatMap((child) => linksIn(child)) : [];
}

/** Whether these nodes only cite: links, placed by separators and notes such as "page 4". */
function onlyCites(nodes: ReadonlyArray<PhrasingContent>): boolean {
  return nodes.every((node) =>
    node.type === "link"
      ? true
      : "children" in node
        ? onlyCites(node.children)
        : !("value" in node) || CITATION_NOTE.test(node.value),
  );
}

/**
 * A paragraph that ends by citing its sources, such as "Source: [A](…), page 4.", as the words
 * before the "Source:" label and the links after it. The label must start a sentence, and only
 * citations may follow it.
 */
function splitSources(
  children: ReadonlyArray<PhrasingContent>,
): { readonly head: ReadonlyArray<PhrasingContent>; readonly links: ReadonlyArray<Link> } | null {
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    const before = children.slice(0, index);
    let head: ReadonlyArray<PhrasingContent> | null = null;
    if (child.type === "text") {
      const label = SOURCES_LABEL_AT_END.exec(child.value);
      if (label) head = [...before, { type: "text", value: child.value.slice(0, label.index) }];
    } else if (
      (child.type === "strong" || child.type === "emphasis") &&
      SOURCES_LABEL.test(textOf(child.children).trim())
    ) {
      head = before;
    }
    if (head === null || !SENTENCE_START.test(textOf(head).trim())) continue;
    const tail = children.slice(index + 1);
    if (!onlyCites(tail)) continue;
    const links = tail.flatMap((node) => linksIn(node));
    return links.length > 0 ? { head, links } : null;
  }
  return null;
}

function namesItsSite(link: Link): boolean {
  const label = textOf(link.children).trim();
  return (
    label.length > 0 && !URL_LIKE.test(label) && label.split(/\s+/).length <= CITED_NAME_MAX_WORDS
  );
}

/**
 * The links a bracket opened just before `nodes[start]` holds when it holds nothing else and one
 * is labelled with a title, such as "([Rents climb again](…))", and the index of the text that
 * closes it. Labels that already name their sites, such as "([ABC](…))", are read as written.
 */
function citedRun(
  nodes: ReadonlyArray<PhrasingContent>,
  start: number,
): { readonly links: ReadonlyArray<Link>; readonly close: number } | null {
  const links: Link[] = [];
  for (let index = start; ; index += 2) {
    const node = nodes[index];
    if (node?.type !== "link" || siteOf(node.url) === null) return null;
    links.push(node);
    const after = nodes[index + 1];
    if (after?.type !== "text") return null;
    if (/^\s*\)/.test(after.value)) {
      return links.every(namesItsSite) ? null : { links, close: index + 1 };
    }
    if (!/^\s*(?:[,;]|and)?\s*$/i.test(after.value)) return null;
  }
}

/** A path is read as its last segment: the directories are noise to a listener. */
function speakInlineCode(value: string): string {
  const trimmed = value.trim();
  if (!PATH_LIKE.test(trimmed)) return trimmed;
  const withoutPosition = trimmed.replace(/:\d+(?::\d+)?$/, "");
  return withoutPosition.split(/[/\\]/).findLast((segment) => segment.length > 0) ?? trimmed;
}

function speakInline(nodes: ReadonlyArray<PhrasingContent>, resolve: M): string {
  let out = "";
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    const cited = node.type === "link" && /\(\s*$/.test(out) ? citedRun(nodes, index) : null;
    if (cited !== null) {
      out += citedFrom(distinctSites(cited.links), resolve);
      index = cited.close - 1;
      continue;
    }
    switch (node.type) {
      case "text":
        out += node.value;
        break;
      case "inlineCode":
        out += speakInlineCode(node.value);
        break;
      case "emphasis":
      case "strong":
      case "delete":
        out += speakInline(node.children, resolve);
        break;
      case "link": {
        const label = speakInline(node.children, resolve).trim();
        if (label.length > 0 && !URL_LIKE.test(label)) {
          out += label;
          break;
        }
        const host = hostOf(node.url);
        out += host
          ? resolve(msg`a link to ${{ host }}`)
          : resolve(msg({ context: "spoken in place of a web address" })`a link`);
        break;
      }
      case "image":
        out += node.alt?.trim()
          ? resolve(msg`an image of ${{ description: node.alt.trim() }}`)
          : resolve(msg({ context: "spoken in place of a picture" })`an image`);
        break;
      case "break":
        out += " ";
        break;
      default:
        break;
    }
  }
  return out;
}

function speakBlock(node: RootContent, resolve: M): ReadonlyArray<string> {
  switch (node.type) {
    case "paragraph": {
      const sources = splitSources(node.children);
      if (sources === null) return [endSentence(speakInline(node.children, resolve))];
      return [
        endSentence(speakInline(sources.head, resolve)),
        sourcesOnScreen(sources.links, resolve),
      ];
    }
    case "heading":
      return [endSentence(speakInline(node.children, resolve))];
    case "blockquote":
      return speakBlocks(node.children, resolve);
    case "list": {
      const first = node.start ?? 1;
      return node.children.flatMap((item, index) => {
        const lines = speakBlocks(item.children, resolve);
        const [head, ...rest] = lines.filter((line) => line.length > 0);
        if (head === undefined) return [];
        return [node.ordered ? `${first + index}. ${head}` : head, ...rest];
      });
    }
    case "code": {
      const code = node.value.trim();
      if (code.length > 0 && !code.includes("\n") && code.length <= SPOKEN_CODE_BLOCK_MAX_LENGTH) {
        return [endSentence(code)];
      }
      return [resolve(msg("A code block is on screen."))];
    }
    case "table": {
      const rows = Math.max(0, node.children.length - 1);
      return [
        resolve(
          msg`${plural({ rows }, { "=0": "A table is on screen.", one: part`A table with ${{ rows }} row is on screen.`, other: part`A table with ${{ rows }} rows is on screen.` })}`,
        ),
      ];
    }
    default:
      return [];
  }
}

/** Blocks in order; a list of sources becomes one sentence instead of each title read out. */
function speakBlocks(nodes: ReadonlyArray<RootContent>, resolve: M): ReadonlyArray<string> {
  const lines: string[] = [];
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    const next = nodes[index + 1];
    const label =
      node.type === "paragraph" || node.type === "heading" ? textOf(node.children).trim() : "";
    const sources = SOURCES_LABEL.test(label) && next?.type === "list" ? linksIn(next) : [];
    if (sources.length === 0) {
      lines.push(...speakBlock(node, resolve));
      continue;
    }
    lines.push(sourcesOnScreen(sources, resolve));
    index += 1;
  }
  return lines;
}

/**
 * Rewrites a chat message, written to be read, into text a voice can speak: no markup, no web
 * addresses or directory paths, and tables and long code named rather than recited.
 */
export function toSpeakableText(markdown: string, resolve: M = mFallback): string {
  const tree = parser.parse(markdown);
  return speakBlocks(tree.children, resolve)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Where to pick a message back up after an interruption at `offset`: the start of the sentence
 * being spoken, so the listener hears a whole thought rather than half a word.
 */
export function sentenceStartBefore(text: string, offset: number): number {
  const limit = Math.max(0, Math.min(offset, text.length));
  for (let index = limit - 1; index > 0; index -= 1) {
    const char = text[index - 1]!;
    if (char === "\n") return index;
    if (/[.!?…]/.test(char) && /\s/.test(text[index]!)) {
      let start = index;
      while (start < limit && /\s/.test(text[start]!)) start += 1;
      return start;
    }
  }
  return 0;
}
