import { describe, expect, it } from "vite-plus/test";

import { citedHtmlLines } from "./fileCitationLines.ts";

const REPORT = [
  "<!doctype html>", // 1
  "<html><head><title>Harbour report</title>", // 2
  "<style>p::before { content: 'opens at dawn' }</style></head>", // 3
  "<body>", // 4
  "<h1>The harbour &amp; the quay</h1>", // 5
  '<p class="lede"', // 6
  '   data-note="opens at dawn">The harbour opens at <b>dawn</b>,', // 7
  "caf&eacute; first.</p>", // 8
  '<script>const label = "opens at dawn";</script>', // 9
  "<!-- opens at dawn -->", // 10
  "<h2>Again</h2>", // 11
  "<p>The harbour opens at dawn.</p>", // 12
  "</body></html>", // 13
].join("\n");

const lines = (text: string, context: { before: string; after: string } | null = null) =>
  citedHtmlLines({ source: REPORT, text, context });

describe("citedHtmlLines", () => {
  it("reads only what the page shows, across tags that span lines", () => {
    expect(lines("dawn, café first", { before: "The harbour opens at ", after: "." })).toEqual({
      startLine: 7,
      endLine: 8,
    });
    expect(lines("The harbour & the quay")).toEqual({ startLine: 5, endLine: 5 });
    expect(
      citedHtmlLines({
        source: "<title-card>Harbour</title-card>\n<p>The tide turns at dawn.</p>",
        text: "The tide turns at dawn.",
        context: null,
      }),
    ).toEqual({ startLine: 2, endLine: 2 });
  });

  it("tells a repeated passage apart by the text around it", () => {
    expect(
      lines("opens at dawn", { before: "café first.\nAgain\nThe harbour ", after: "." }),
    ).toEqual({
      startLine: 12,
      endLine: 12,
    });
    expect(lines("opens at dawn")).toEqual({ startLine: 7, endLine: 12 });
  });

  it("takes the whole file for text the source does not hold", () => {
    expect(lines("drawn by a script")).toEqual({ startLine: 1, endLine: 13 });
  });
});
