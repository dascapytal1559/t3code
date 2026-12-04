import { describe, expect, it } from "vite-plus/test";

import { cardinal, toSpokenForm } from "./spokenForm.ts";

describe("cardinal", () => {
  it.each([
    ["0", "zero"],
    ["7", "seven"],
    ["12", "twelve"],
    ["40", "forty"],
    ["99", "ninety-nine"],
    ["100", "one hundred"],
    ["148", "one hundred and forty-eight"],
    ["1005", "one thousand and five"],
    ["1234", "one thousand two hundred and thirty-four"],
    ["118309", "one hundred and eighteen thousand three hundred and nine"],
    ["2000000", "two million"],
    ["3000042", "three million and forty-two"],
    ["007", "seven"],
  ])("says %s as %s", (digits, words) => {
    expect(cardinal(digits)).toBe(words);
  });

  it("reads a number too long to name digit by digit", () => {
    expect(cardinal("1234567890123456")).toBe(
      "one two three four five six seven eight nine zero one two three four five six",
    );
  });
});

describe("toSpokenForm", () => {
  it.each([
    // The readings the chosen voice got wrong when handed digits.
    ["All 148 tests pass.", "All one hundred and forty-eight tests pass."],
    [
      "It finished at 2:14 a.m. Nothing needs you.",
      "It finished at two fourteen in the morning. Nothing needs you.",
    ],
    ["Step 7 of 12 failed.", "Step seven of twelve failed."],
    ["It cost $4.50 to run.", "It cost four dollars and fifty cents to run."],
    ["We are on version 3.2.1 now.", "We are on version three point two point one now."],
    ["Open config.json first.", "Open config dot json first."],
  ])("spells out %s", (written, spoken) => {
    expect(toSpokenForm(written)).toBe(spoken);
  });

  it.each([
    ["at 2:05 p.m.", "at two oh five in the afternoon."],
    ["at 9 am sharp", "at nine in the morning sharp"],
    ["by 6:30pm", "by six thirty in the evening"],
    ["at 11:45 PM tonight", "at eleven forty-five at night tonight"],
    ["at 12:10 a.m. today", "at twelve ten at night today"],
    ["until 17:15Z", "until five fifteen in the evening UTC"],
    ["at 09:05", "at nine oh five in the morning"],
    ["a 3:45 run", "a three forty-five run"],
    ["at 14:00", "at two in the afternoon"],
  ])("says the time in %s", (written, spoken) => {
    expect(toSpokenForm(written)).toBe(spoken);
  });

  it.each([
    ["on 2026-12-03", "on the third of December twenty twenty-six"],
    [
      "until 2026-12-02T17:15Z",
      "until the second of December twenty twenty-six at five fifteen in the evening UTC",
    ],
    ["on 3 Dec 2026", "on the third of December twenty twenty-six"],
    ["on December 3, 2026", "on December the third twenty twenty-six"],
    ["The tour is on 3 January. All filed.", "The tour is on the third of January. All filed."],
    ["It is 12 December. Done.", "It is the twelfth of December. Done."],
    ["on 3 January 2027. All filed.", "on the third of January twenty twenty-seven. All filed."],
    ["on 3 May. Done.", "on the third of May. Done."],
    ["on 3 Dec. next week", "on the third of December next week"],
    ["on 3 Dec. Next week", "on the third of December. Next week"],
    ["on 3 Dec. 2026", "on the third of December twenty twenty-six"],
    ["on 3 Dec.", "on the third of December."],
    ["on Dec. 3", "on December the third"],
    ["since Dec. 2026", "since December twenty twenty-six"],
    ["It was January. 3 people came.", "It was January. three people came."],
    [
      "It was January. 2027 was quieter.",
      "It was January. two thousand and twenty-seven was quieter.",
    ],
    ["since 2019", "since twenty nineteen"],
    ["in 2005", "in two thousand and five"],
    ["in 1905", "in nineteen oh five"],
    ["the 1st, 2nd, 3rd and 22nd", "the first, second, third and twenty-second"],
    ["the 30th", "the thirtieth"],
  ])("says the date in %s", (written, spoken) => {
    expect(toSpokenForm(written)).toBe(spoken);
  });

  it.each([
    ["$53 a month", "fifty-three dollars a month"],
    ["$1", "one dollar"],
    ["$0.50", "fifty cents"],
    ["$0.003 each", "zero point zero zero three dollars each"],
    ["$1.2M raised", "one point two million dollars raised"],
    ["£5", "five pounds"],
    ["62% done", "sixty-two percent done"],
    ["2.5%", "two point five percent"],
    ["65 MB", "sixty-five megabytes"],
    ["1 GB", "one gigabyte"],
    ["8.1s", "eight point one seconds"],
    ["in 24 ms", "in twenty-four milliseconds"],
    ["8x faster", "eight times faster"],
    ["88k characters", "eighty-eight thousand characters"],
    ["24 kHz", "twenty-four kilohertz"],
    ["0.45 GB", "zero point four five gigabytes"],
    ["118,309 characters", "one hundred and eighteen thousand three hundred and nine characters"],
    ["182/182 tests", "one hundred and eighty-two out of one hundred and eighty-two tests"],
    ["3-5 minutes", "three to five minutes"],
    ["2–3 seconds", "two to three seconds"],
    ["around the clock, 24/7", "around the clock, twenty-four seven"],
    ["PR #4821", "PR number four thousand eight hundred and twenty-one"],
    ["a delta of -0.3", "a delta of minus zero point three"],
    ["v6.5.2", "version six point five point two"],
    ["iPhone 18 Pro", "iPhone eighteen Pro"],
    ["T3 Code", "T three Code"],
    ["~5 minutes, ≈ $3", "about five minutes, about three dollars"],
    ["after 31m33s", "after thirty-one minutes and thirty-three seconds"],
    ["took 2h 5m", "took two hours and five minutes"],
    ["13.9 chars/s", "thirteen point nine chars per second"],
    ["$53/month", "fifty-three dollars per month"],
  ])("says the amount in %s", (written, spoken) => {
    expect(toSpokenForm(written)).toBe(spoken);
  });

  it.each([
    [
      "See https://github.com/acme/repo/pull/12 for more.",
      "See a link to github dot com for more.",
    ],
    ["Mail ops@example.com today.", "Mail ops at example dot com today."],
    ["It is in apps/mobile/src/session.ts:42 now.", "It is in session dot ts now."],
    ["Look in ~/Projects/ledger/data/report.md", "Look in report dot md"],
    ["Read README.md.", "Read README dot md."],
    ["Visit example.com soon.", "Visit example dot com soon."],
    ["At commit e2b100df3e.", "At commit an ID."],
    ["Run 3fa85f64-5717-4562-b3fc-2c963f66afa6 ended.", "Run an ID ended."],
  ])("names links, paths and IDs in %s", (written, spoken) => {
    expect(toSpokenForm(written)).toBe(spoken);
  });

  it.each([
    ["Settings → Voice → Speed", "Settings, then Voice, then Speed"],
    ["fast & simple", "fast and simple"],
    ["yes/no", "yes or no"],
    ["CI/CD and I/O", "CI CD and I O"],
    ["the snake_case_name value", "the snake case name value"],
    ["**Done** with `code` and ~tildes~", "Done with code and tildes"],
    ["It works — mostly.", "It works, mostly."],
    ["e.g. this, i.e. that, etc.", "for example, this, that is, that, et cetera."],
    ["web vs. phone", "web versus phone"],
    ["≥ 5 and <= 3", "at least five and at most three"],
    ["a + b = c", "a plus b equals c"],
    ["Shipped ✅ 🎉", "Shipped"],
    ["@firstmate said so", "firstmate said so"],
  ])("words or drops the symbols in %s", (written, spoken) => {
    expect(toSpokenForm(written)).toBe(spoken);
  });

  it("leaves plain prose alone", () => {
    const prose = "The build passed, and nothing needs you right now. Should I retry it?";
    expect(toSpokenForm(prose)).toBe(prose);
  });

  it("keeps one sentence per line and never leaves a digit", () => {
    const spoken = toSpokenForm(
      "Three of the 4 workers finished at 02:14.\nHarbour sync is at 62%, on 3.2.1.\n\n",
    );
    expect(spoken.split("\n")).toHaveLength(2);
    expect(spoken).not.toMatch(/\d/);
  });

  it("is settled: saying it twice changes nothing", () => {
    const once = toSpokenForm(
      "At 2:14 a.m. step 7 of 12 cost $4.50, 62% of v3.2.1 in config.json.",
    );
    expect(toSpokenForm(once)).toBe(once);
  });
});

describe("toSpokenForm cues and holds", () => {
  const warmLondon = { cues: ["softly", "sighs", "laughs"], durations: true };

  it("removes every cue for a voice that performs none, never saying it", () => {
    expect(
      toSpokenForm("[softly] Now, listen. Logged... [laughs] and, if I may, rather splendid."),
    ).toBe("Now, listen. Logged... and, if I may, rather splendid.");
    expect(toSpokenForm("Done [sighs].\n[laughs] Right.")).toBe("Done.\nRight.");
  });

  it("keeps only the cues a voice declares, and none where they would shape nothing", () => {
    expect(
      toSpokenForm(
        "[softly] Now, listen. [slow] Logged... [laughs] and splendid [sighs].",
        warmLondon,
      ),
    ).toBe("[softly] Now, listen. Logged... [laughs] and splendid.");
    expect(toSpokenForm("Well [laughs]", warmLondon)).toBe("Well");
    expect(toSpokenForm("[sighs]", warmLondon)).toBe("");
  });

  it("says a held time as a duration only for a voice that asks for it", () => {
    expect(toSpokenForm("Plank 1:24, logged at 7:09 pm.", warmLondon)).toBe(
      "Plank, one minute twenty-four, logged at seven oh nine in the evening.",
    );
    expect(toSpokenForm("Held for 0:45, then hold 2:00.", warmLondon)).toBe(
      "Held for forty-five seconds, then hold, two minutes.",
    );
    expect(toSpokenForm("Plank 1:24.")).toBe("Plank one twenty-four.");
  });

  it("respells a word the voice says wrong, only as a whole word", () => {
    expect(toSpokenForm("Saturday, Saturdays.", { respellings: { Saturday: "Satter-day" } })).toBe(
      "Satter-day, Saturdays.",
    );
  });
});
