import { describe, expect, it } from "vite-plus/test";

import { groupVoicesByAccent } from "./voiceGroups";

const voice = (id: string, locale: string) => ({ id, locale });

describe("groupVoicesByAccent", () => {
  it("offers British, American, Australian and character voices in that order, others last", () => {
    const groups = groupVoicesByAccent(
      [
        voice("pirate", "character"),
        voice("warm-melbourne", "en-au"),
        voice("hugh", "en-gb"),
        voice("zoey", "en-us"),
        voice("kiwi", "en-nz"),
        voice("warm-london", "en-gb"),
      ],
      "hugh",
    );
    expect(groups.map((group) => [group.locale, group.voices.map((entry) => entry.id)])).toEqual([
      ["en-gb", ["hugh", "warm-london"]],
      ["en-us", ["zoey"]],
      ["en-au", ["warm-melbourne"]],
      ["character", ["pirate"]],
      [null, ["kiwi"]],
    ]);
    expect(groups.at(-1)?.title).toBeNull();
    expect(groups.every((group) => group.locale === null || group.title !== null)).toBe(true);
  });

  it("leads each group with the default voice and leaves out empty groups", () => {
    const groups = groupVoicesByAccent(
      [voice("old-toorak", "en-au"), voice("warm-melbourne", "en-au")],
      "warm-melbourne",
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.voices.map((entry) => entry.id)).toEqual(["warm-melbourne", "old-toorak"]);
  });
});
