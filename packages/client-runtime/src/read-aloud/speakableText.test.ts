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
      name: "says cited sources as where they come from, never their titles",
      markdown: [
        "Vacancies are still under 1.5% ([Vacancies stay near record lows for a third month](https://www.acmeproperty.com.au/research/vacancies)), and rents rose 4% ([Domain, November](https://www.domain.com.au/research/rents)).",
        "",
        "**Sources:**",
        "- [Rents climb for the ninth straight quarter](https://www.abc.net.au/news/2026-11-20/rents-climb/104512345)",
        "- [Why the rental crunch isn't easing](https://www.theguardian.com/australia-news/2026/nov/21/rental-crunch)",
        "- [Tenants squeezed again](https://www.abc.net.au/news/2026-11-28/tenants-squeezed/104598765)",
        "- [Rental report, November](https://betterhealth.vic.gov.au/rent)",
      ].join("\n"),
      spoken:
        "Vacancies are still under 1.5% (from Acmeproperty), and rents rose 4% (Domain, November).\nSources from ABC, Theguardian and others are on screen.",
    },
    {
      name: "says a line of sources as one short mention",
      markdown:
        "Sources: [Ferry timetable changes](https://www.bbc.co.uk/news/x) (route map), [Safety update](https://www.tga.gov.au/news/y).",
      spoken: "Sources from BBC and TGA are on screen.",
    },
    {
      name: "keeps the words of a link in a sentence, and glosses a source cited after it",
      markdown:
        "The [Acme Dusk](https://shop.example.com/dusk) straps on the same way. Source: [POD manual](https://cdn.acmeshop.com/pod.pdf), page 4.",
      spoken: "The Acme Dusk straps on the same way.\nA source from Acmeshop is on screen.",
    },
    {
      name: "reads a sentence that starts with a sources label and goes on past its link",
      markdown:
        "Reference: [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) requires a 405 response to include an Allow header.",
      spoken: "Reference: RFC 9110 requires a 405 response to include an Allow header.",
    },
    {
      name: "reads a short sentence that goes on past the link after its sources label",
      markdown: "Reference: [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) is binding.",
      spoken: "Reference: RFC 9110 is binding.",
    },
    {
      name: "finds the sources cited after a sentence that started with a label",
      markdown:
        "Source: [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) says so. Sources: [Errata](https://www.bbc.co.uk/news/x).",
      spoken: "Source: RFC 9110 says so.\nA source from BBC is on screen.",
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
