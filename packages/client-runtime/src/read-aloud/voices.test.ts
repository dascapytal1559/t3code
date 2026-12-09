import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { agentVoiceId, groupVoicesByAccent, projectVoice } from "./voices.ts";

const ALBERT = ProjectId.make("project-albert");
const FIRSTMATE = ProjectId.make("project-firstmate");

const voices = [
  { id: "hugh", name: "Hugh", locale: "en-gb", description: "" },
  { id: "maeve", name: "Maeve", locale: "en-gb", description: "" },
  { id: "warm-london", name: "Warm London", locale: "en-gb", description: "", cues: ["laughs"] },
  {
    id: "warm-melbourne",
    name: "Warm Melbourne",
    locale: "en-au",
    description: "",
    cues: ["laughs"],
    defaultForProjects: [ALBERT],
  },
];

describe("projectVoice", () => {
  it("gives a project's threads the voice its environment names for it, and others none", () => {
    expect(projectVoice(voices, ALBERT)).toBe("warm-melbourne");
    expect(projectVoice(voices, FIRSTMATE)).toBeUndefined();
    expect(projectVoice(undefined, ALBERT)).toBeUndefined();
  });
});

describe("agentVoiceId", () => {
  it("reads an agent in the voice saved for it, ahead of its project's", () => {
    expect(agentVoiceId(voices, "maeve", ALBERT)).toBe("maeve");
    expect(agentVoiceId(voices, "maeve", FIRSTMATE)).toBe("maeve");
  });

  it("falls back to the project's voice, then to none for the default", () => {
    expect(agentVoiceId(voices, undefined, ALBERT)).toBe("warm-melbourne");
    expect(agentVoiceId(voices, undefined, FIRSTMATE)).toBeUndefined();
    expect(agentVoiceId(voices, undefined, undefined)).toBeUndefined();
  });

  it("passes over a saved voice the environment no longer offers", () => {
    expect(agentVoiceId(voices, "retired-voice", ALBERT)).toBe("warm-melbourne");
    expect(agentVoiceId(voices, "retired-voice", FIRSTMATE)).toBeUndefined();
  });

  it("keeps the saved voice while the environment's voices are not known", () => {
    expect(agentVoiceId(undefined, "maeve", ALBERT)).toBe("maeve");
  });
});

describe("groupVoicesByAccent", () => {
  const voice = (id: string, locale: string) => ({ id, locale });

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
    expect(groups.map((group) => [group.accent, group.voices.map((entry) => entry.id)])).toEqual([
      ["en-gb", ["hugh", "warm-london"]],
      ["en-us", ["zoey"]],
      ["en-au", ["warm-melbourne"]],
      ["character", ["pirate"]],
      [null, ["kiwi"]],
    ]);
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
