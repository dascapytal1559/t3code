import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  agentVoiceKey,
  projectVoice,
  readAloudVoices,
  sanitizeAgentVoices,
  withAgentVoice,
} from "./agentVoice";

const MAC = EnvironmentId.make("environment-mac");
const FIRSTMATE = { environmentId: MAC, threadId: ThreadId.make("thread-firstmate") };
const ALBERT = { environmentId: MAC, threadId: ThreadId.make("thread-albert") };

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

describe("readAloudVoices", () => {
  const preferences = {
    readAloudEnvironmentVoice: "hugh",
    readAloudVoice: "phone-karen",
    readAloudAgentVoices: { [agentVoiceKey(FIRSTMATE)]: { environmentVoice: "maeve" } },
  };

  it("reads an agent in its own voice and the others in the phone-wide one", () => {
    expect(readAloudVoices(preferences, FIRSTMATE)).toEqual({
      environmentVoice: "maeve",
      phoneVoice: "phone-karen",
    });
    expect(readAloudVoices(preferences, ALBERT)).toEqual({
      environmentVoice: "hugh",
      phoneVoice: "phone-karen",
    });
  });

  it("reads an agent in its project's voice unless it chose its own", () => {
    expect(readAloudVoices(preferences, ALBERT, "warm-melbourne").environmentVoice).toBe(
      "warm-melbourne",
    );
    expect(readAloudVoices(preferences, FIRSTMATE, "warm-melbourne").environmentVoice).toBe(
      "maeve",
    );
  });

  it("reads the agent's own phone voice when the phone reads", () => {
    const own = {
      ...preferences,
      readAloudAgentVoices: { [agentVoiceKey(ALBERT)]: { phoneVoice: "phone-daniel" } },
    };
    expect(readAloudVoices(own, ALBERT)).toEqual({
      environmentVoice: "hugh",
      phoneVoice: "phone-daniel",
    });
  });

  it("uses the phone-wide voices for text that belongs to no agent", () => {
    expect(readAloudVoices(preferences, null)).toEqual({
      environmentVoice: "hugh",
      phoneVoice: "phone-karen",
    });
  });

  it("leaves the pick to the engine when nothing was chosen", () => {
    expect(readAloudVoices({}, FIRSTMATE)).toEqual({
      environmentVoice: undefined,
      phoneVoice: undefined,
    });
  });
});

describe("withAgentVoice", () => {
  const key = agentVoiceKey(FIRSTMATE);

  it("sets one voice and keeps the agent's other one", () => {
    const voices = withAgentVoice({ [key]: { phoneVoice: "phone-daniel" } }, key, {
      environmentVoice: "maeve",
    });
    expect(voices).toEqual({ [key]: { environmentVoice: "maeve", phoneVoice: "phone-daniel" } });
  });

  it("drops an agent once both of its voices go back to the phone-wide ones", () => {
    const voices = withAgentVoice(
      { [key]: { environmentVoice: "maeve" }, other: { phoneVoice: "phone-daniel" } },
      key,
      { environmentVoice: undefined },
    );
    expect(voices).toEqual({ other: { phoneVoice: "phone-daniel" } });
    expect(withAgentVoice(voices, "other", { phoneVoice: undefined })).toBeUndefined();
  });
});

describe("sanitizeAgentVoices", () => {
  it("keeps well-formed entries and drops the rest", () => {
    expect(
      sanitizeAgentVoices({
        a: { environmentVoice: "maeve", phoneVoice: 3 },
        b: "hugh",
        c: { environmentVoice: "" },
        d: { phoneVoice: "phone-daniel" },
      }),
    ).toEqual({ a: { environmentVoice: "maeve" }, d: { phoneVoice: "phone-daniel" } });
  });

  it("has nothing for a stored value that is not a record", () => {
    expect(sanitizeAgentVoices(["hugh"])).toBeUndefined();
    expect(sanitizeAgentVoices(null)).toBeUndefined();
  });
});
