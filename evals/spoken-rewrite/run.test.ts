import { describe, expect, it } from "vite-plus/test";

import { cases } from "./cases.ts";
import { gradeSpokenRewrite, proseWords } from "./grade.ts";

const CUES = ["softly", "sighs", "laughs"];
const fixture = (id: string) => {
  const found = cases.find((entry) => entry.id === id);
  if (!found) throw new Error(`No case ${id}.`);
  return found;
};

describe("gradeSpokenRewrite", () => {
  it("passes a plain spoken rewrite of a structured message", () => {
    expect(
      gradeSpokenRewrite(
        fixture("list-path-link"),
        "I fixed the sync bug. I moved the retry into the sync queue file and raised the limit from three to five tries, and the pull request is open. Should I also add a test for the offline case?",
        [],
      ),
    ).toEqual([]);
  });

  it("flags Markdown, a spelled-out path and link, and lost facts", () => {
    expect(
      gradeSpokenRewrite(
        fixture("list-path-link"),
        "## Fixed\n- Moved the retry into `apps/mobile/src/state/sync/syncQueue.ts`\n- See https://github.com/acme/app/pull/42",
        [],
      ),
    ).toEqual([
      "markdown: inline code",
      "markdown: heading",
      "markdown: list marker",
      "markdown: link",
      "reads a file path",
      'lost "5"',
      'lost "3"',
      'lost "pull request"',
      'lost "offline"',
      'lost "test"',
      'contains "apps/mobile"',
      'contains "https://"',
      'contains "github.com"',
      'contains "#"',
      'contains "`"',
    ]);
  });

  it("flags a hash read out", () => {
    expect(
      gradeSpokenRewrite(
        fixture("hash-and-ids"),
        "I reverted commit 9f3c2a1b7e on the token refresh branch, and the flaky job is green again.",
        [],
      ),
    ).toEqual(["reads a hash", 'contains "9f3c2a1b7e"', 'contains "9f3c"']);
  });

  it("allows declared cues before the words they shape, and an ellipsis after one", () => {
    expect(
      gradeSpokenRewrite(
        fixture("playful-performance"),
        "Good news: the build FINALLY passed after eleven attempts. [laughs] Bad news... [sighs]... it only passed because I commented out the flaky test. I'll put it back properly tomorrow morning.",
        CUES,
      ),
    ).toEqual([]);
  });

  it("flags an undeclared cue, a cue that shapes no words, and cues in a plain message", () => {
    expect(
      gradeSpokenRewrite(
        fixture("playful-performance"),
        "[giggles] The build passed after eleven attempts [laughs]. The flaky test is out until tomorrow.",
        CUES,
      ),
    ).toEqual(["undeclared cue [giggles]", "a cue shapes no words"]);
    expect(
      gradeSpokenRewrite(
        fixture("plain-confirmation"),
        "[softly] Logged your run: 5 km in 27 minutes. That's your third run this week.",
        CUES,
      ),
    ).toEqual(["1 cues, at most 0"]);
  });

  it("flags a reply far longer than the prose, counting no code or table", () => {
    const table = fixture("table");
    expect(proseWords(table.markdown)).toBe(13);
    const padded = `Fly is my pick for the cold starts. ${"There is much more to say here. ".repeat(6)}`;
    expect(gradeSpokenRewrite(table, padded, [])).toEqual(["50 words, over 40"]);
  });

  it("accepts any listed spelling of a kept fact", () => {
    expect(
      gradeSpokenRewrite(
        fixture("facts-unchanged"),
        "Sam's flight lands at nine forty on the third of January, gate twelve. The taxi is booked for ten fifteen and costs forty-eight dollars.",
        CUES,
      ),
    ).toEqual([]);
  });

  it("names a source and a rubric for every case, with unique ids", () => {
    expect(new Set(cases.map((entry) => entry.id)).size).toBe(cases.length);
    for (const entry of cases) {
      expect(entry.source.length).toBeGreaterThan(0);
      expect(entry.rubric.length).toBeGreaterThan(0);
    }
  });
});
