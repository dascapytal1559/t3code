import type { PhrasingContent, RootContent } from "mdast";
import { msg } from "gt-react-native";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { m, type MessageResolver } from "../../i18n/messages";

const parser = unified().use(remarkParse).use(remarkGfm);

/** A fenced block this short reads fine aloud (a command, a file name); longer ones are named instead. */
const SPOKEN_CODE_BLOCK_MAX_LENGTH = 80;

const SENTENCE_END = /[.!?:;…]["')\]]*$/;
const URL_LIKE = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+$/i;
const PATH_LIKE = /^[~.]?[\w@.-]*(?:[/\\][\w@.+-]+)+(?::\d+(?::\d+)?)?$/;

function endSentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  return SENTENCE_END.test(trimmed) ? trimmed : `${trimmed}.`;
}

function hostOf(url: string): string | null {
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:www\.)?([^/?#:\s]+)/i.exec(url);
  return match?.[1] ?? null;
}

/** A path is read as its last segment: the directories are noise to a listener. */
function speakInlineCode(value: string): string {
  const trimmed = value.trim();
  if (!PATH_LIKE.test(trimmed)) return trimmed;
  const withoutPosition = trimmed.replace(/:\d+(?::\d+)?$/, "");
  return withoutPosition.split(/[/\\]/).findLast((segment) => segment.length > 0) ?? trimmed;
}

function speakInline(nodes: ReadonlyArray<PhrasingContent>, resolve: MessageResolver): string {
  let out = "";
  for (const node of nodes) {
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
          ? resolve(msg("a link to {host}", { host }))
          : resolve(msg("a link", { $context: "spoken in place of a web address" }));
        break;
      }
      case "image":
        out += node.alt?.trim()
          ? resolve(msg("an image of {description}", { description: node.alt.trim() }))
          : resolve(msg("an image", { $context: "spoken in place of a picture" }));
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

function speakBlock(node: RootContent, resolve: MessageResolver): ReadonlyArray<string> {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return [endSentence(speakInline(node.children, resolve))];
    case "blockquote":
      return node.children.flatMap((child) => speakBlock(child, resolve));
    case "list": {
      const first = node.start ?? 1;
      return node.children.flatMap((item, index) => {
        const lines = item.children.flatMap((child) => speakBlock(child, resolve));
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
          msg(
            "{rows, plural, =0 {A table is on screen.} one {A table with {rows} row is on screen.} other {A table with {rows} rows is on screen.}}",
            { rows },
          ),
        ),
      ];
    }
    default:
      return [];
  }
}

/**
 * Rewrites a chat message, written to be read, into text a voice can speak: no markup, no web
 * addresses or directory paths, and tables and long code named rather than recited.
 */
export function toSpeakableText(markdown: string, resolve: MessageResolver = m): string {
  const tree = parser.parse(markdown);
  return tree.children
    .flatMap((node) => speakBlock(node, resolve))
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
