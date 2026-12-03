import { EnvironmentId } from "@t3tools/contracts";
import {
  collectAssistantCitations,
  expandAssistantCitationsForProvider,
  serializeAssistantCitation,
} from "@t3tools/shared/assistantCitations";
import { describe, expect, it } from "vite-plus/test";

import { buildFileCitation, citedSourceLines, splitSourceLines } from "./fileCitation";

const environmentId = EnvironmentId.make("local");

const NOTES = [
  "# Release notes", // 1
  "", // 2
  "The harbour opens at **dawn** and the first", // 3
  "boat leaves [the quay](https://example.com/the-quay) soon after.", // 4
  "", // 5
  "1. Check the tide table", // 6
  "2. Load the crates", // 7
  "", // 8
  "```sh", // 9
  "make boat", // 10
  "```", // 11
  "", // 12
  "Check the tide table before you leave the quay.", // 13
].join("\n");

const lines = (text: string, context: { before: string; after: string } | null = null) =>
  citedSourceLines({ lines: splitSourceLines(NOTES), firstLine: 1, text, context });

describe("citedSourceLines", () => {
  it("finds the line a passage was written on", () => {
    expect(lines("opens at dawn")).toStrictEqual({ startLine: 3, endLine: 3 });
  });

  it("follows a passage across lines, past markup the page does not show", () => {
    expect(lines("dawn and the first\nboat leaves the quay soon")).toStrictEqual({
      startLine: 3,
      endLine: 4,
    });
  });

  it("counts from the line the piece starts at", () => {
    expect(
      citedSourceLines({
        lines: ["", "Second piece of the file."],
        firstLine: 40,
        text: "piece of the file",
        context: null,
      }),
    ).toStrictEqual({ startLine: 41, endLine: 41 });
  });

  it("matches a selection that starts and ends inside words", () => {
    expect(lines("arbour opens at da")).toStrictEqual({ startLine: 3, endLine: 3 });
  });

  it("spans list items whose numbers the page draws itself", () => {
    expect(lines("Check the tide table\nLoad the crates")).toStrictEqual({
      startLine: 6,
      endLine: 7,
    });
  });

  it("covers every place a repeated passage could be when nothing tells them apart", () => {
    expect(lines("Check the tide table")).toStrictEqual({ startLine: 6, endLine: 13 });
  });

  it("tells a repeated passage apart by the text around it", () => {
    expect(
      lines("Check the tide table", { before: "x make boat\n", after: " before you leave th" }),
    ).toStrictEqual({ startLine: 13, endLine: 13 });
    expect(
      lines("Check the tide table", { before: "soon after.\n", after: "\nLoad the crates" }),
    ).toStrictEqual({ startLine: 6, endLine: 6 });
  });

  it("tells a paragraph repeated whole apart by the heading above it", () => {
    const paragraph =
      "Crates are loaded heaviest first. Live shellfish travel in the shaded locker.";
    const source = ["## Cargo (part 2)", "", paragraph, "", "## Cargo (part 3)", "", paragraph];
    expect(
      citedSourceLines({
        lines: source,
        firstLine: 1,
        text: "shaded",
        context: {
          before: "o (part 3)\nCrates are loaded heaviest first. Live shellfish travel in the ",
          after: " locker.",
        },
      }),
    ).toStrictEqual({ startLine: 7, endLine: 7 });
  });

  it("takes the whole piece, without its blank edges, when the passage is not in it", () => {
    expect(
      citedSourceLines({
        lines: ["", "Alpha beta.", "Gamma.", ""],
        firstLine: 10,
        text: "nowhere to be found",
        context: null,
      }),
    ).toStrictEqual({ startLine: 11, endLine: 12 });
  });

  it("takes the whole piece for a selection with no words", () => {
    expect(lines("**")).toStrictEqual({ startLine: 1, endLine: 13 });
  });
});

describe("buildFileCitation", () => {
  it("builds the citation the desktop's file viewer sends", () => {
    const citation = buildFileCitation({
      environmentId,
      path: "/repo/docs/notes.md",
      lines: { startLine: 9, endLine: 4 },
      text: "  Ship it.\n",
    });
    expect(citation).toStrictEqual({
      environmentId,
      path: "/repo/docs/notes.md",
      startLine: 4,
      endLine: 9,
      text: "Ship it.",
    });
    const chip = serializeAssistantCitation({ ...citation!, comment: "Is this still true?" });
    expect(chip.startsWith("[File quote](t3-citation://v1/file/local?path=")).toBe(true);
    expect(collectAssistantCitations(`See ${chip} please`)[0]?.citation).toStrictEqual({
      ...citation,
      comment: "Is this still true?",
    });
    const sent = expandAssistantCitationsForProvider(`See ${chip} please`);
    expect(sent.startsWith("See [file-quote-1] please\n\n<file_citations>")).toBe(true);
    expect(sent).toContain('"path": "/repo/docs/notes.md"');
    expect(sent).toContain('"startLine": 4');
  });

  it("refuses a blank selection", () => {
    expect(
      buildFileCitation({
        environmentId,
        path: "/repo/notes.md",
        lines: { startLine: 1, endLine: 1 },
        text: " \n\t",
      }),
    ).toBeNull();
  });
});
