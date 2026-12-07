import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { projectVoice } from "./voices.ts";

describe("projectVoice", () => {
  const voices = [
    { id: "hugh", name: "Hugh", locale: "en-gb", description: "" },
    { id: "warm-london", name: "Warm London", locale: "en-gb", description: "", cues: ["laughs"] },
    {
      id: "warm-melbourne",
      name: "Warm Melbourne",
      locale: "en-au",
      description: "",
      cues: ["laughs"],
      defaultForProjects: [ProjectId.make("project-albert")],
    },
  ];

  it("gives a project's threads the voice its environment names for it, and others none", () => {
    expect(projectVoice(voices, ProjectId.make("project-albert"))).toBe("warm-melbourne");
    expect(projectVoice(voices, ProjectId.make("project-firstmate"))).toBeUndefined();
    expect(projectVoice(undefined, ProjectId.make("project-albert"))).toBeUndefined();
  });
});
