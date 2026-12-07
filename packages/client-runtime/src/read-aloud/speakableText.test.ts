import { describe, expect, it } from "vite-plus/test";

import { sentenceStartBefore, toSpeakableText } from "./speakableText.ts";

describe("toSpeakableText", () => {
  it.each([
    {
      name: "strips emphasis, headings and list markers",
      markdown: "## Status\n\nThe build is **green** and _fast_.\n\n- lint passed\n- tests passed",
      spoken: "Status.\nThe build is green and fast.\nlint passed.\ntests passed.",
    },
    {
      name: "numbers an ordered list",
      markdown: "3. third\n4. fourth",
      spoken: "3. third.\n4. fourth.",
    },
    {
      name: "says a link's words, or where a bare address goes",
      markdown: "See [the pull request](https://example.com/pr/1) or https://docs.example.com/a/b.",
      spoken: "See the pull request or a link to docs.example.com.",
    },
    {
      name: "reads a path as its file name",
      markdown: "I changed `apps/mobile/src/features/voice/session.ts:42` and `README.md`.",
      spoken: "I changed session.ts and README.md.",
    },
    {
      name: "names a long code block and a table instead of reciting them",
      markdown:
        "Run this:\n\n```sh\nvp run check\nvp run test\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |",
      spoken: "Run this:\nA code block is on screen.\nA table with 2 rows is on screen.",
    },
    {
      name: "reads a one-line command",
      markdown: "```sh\nvp run check\n```",
      spoken: "vp run check.",
    },
    {
      name: "reads a quote and skips raw HTML and rules",
      markdown: "> Ship it\n\n<details>hidden</details>\n\n---\n\nDone",
      spoken: "Ship it.\nDone.",
    },
  ])("$name", ({ markdown, spoken }) => {
    expect(toSpeakableText(markdown)).toBe(spoken);
  });
});

describe("sentenceStartBefore", () => {
  const text = "One. Two is longer.\nThree!";

  it.each([
    { offset: 0, start: 0 },
    { offset: 3, start: 0 },
    { offset: 5, start: 5 },
    { offset: 12, start: 5 },
    { offset: 22, start: 20 },
    { offset: 999, start: 20 },
  ])("starts at $start for an interruption at $offset", ({ offset, start }) => {
    expect(sentenceStartBefore(text, offset)).toBe(start);
  });
});
