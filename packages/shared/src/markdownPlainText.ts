import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

function inlineText(node: Nodes): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "break":
      return " ";
    case "image":
      return node.alt ?? "";
    case "html":
      return "";
    default:
      return "children" in node ? node.children.map(inlineText).join("") : "";
  }
}

/**
 * Markdown as plain text, one line per block, for surfaces that show no formatting (a phone
 * banner). Code blocks and raw HTML are left out; a table keeps one line per row.
 */
export function markdownPlainText(markdown: string): string {
  const lines: string[] = [];
  const visit = (node: Nodes): void => {
    switch (node.type) {
      case "code":
      case "html":
      case "thematicBreak":
      case "definition":
        return;
      case "heading":
      case "paragraph":
        lines.push(inlineText(node));
        return;
      case "tableRow":
        lines.push(node.children.map(inlineText).join(", "));
        return;
      default:
        if ("children" in node) node.children.forEach(visit);
    }
  };
  visit(parser.parse(markdown));
  return lines
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}
