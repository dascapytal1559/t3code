import { describe, expect, it } from "vite-plus/test";

import { markdownPlainText } from "./markdownPlainText.ts";

describe("markdownPlainText", () => {
  it("keeps each block's words and drops the formatting", () => {
    const markdown = [
      "## Done",
      "",
      "I added `clamp` next to **sum** and the [tests](./a.test.ts) pass.",
      "",
      "- Reads the manifest first",
      "- Asks before it writes",
      "",
      "```ts",
      "clamp(12, 0, 10);",
      "```",
      "",
      "| Step | Result |",
      "| --- | --- |",
      "| Test | 12 passed |",
    ].join("\n");
    expect(markdownPlainText(markdown)).toBe(
      [
        "Done",
        "I added clamp next to sum and the tests pass.",
        "Reads the manifest first",
        "Asks before it writes",
        "Step, Result",
        "Test, 12 passed",
      ].join("\n"),
    );
  });

  it("is empty for a reply that is only code", () => {
    expect(markdownPlainText("```sh\nls\n```")).toBe("");
  });
});
