import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { agentVoiceKey, readAloudVoices, sanitizeAgentVoices, withAgentVoice } from "./agentVoice";

const MAC = EnvironmentId.make("environment-mac");
const FIRSTMATE = { environmentId: MAC, threadId: ThreadId.make("thread-firstmate") };
const ALBERT = { environmentId: MAC, threadId: ThreadId.make("thread-albert") };

describe("readAloudVoices", () => {
  const preferences = { readAloudEnvironmentVoice: "hugh", readAloudVoice: "phone-karen" };

  it("reads an agent in the voice its environment gives it, ahead of the phone-wide one", () => {
    expect(readAloudVoices(preferences, FIRSTMATE, "maeve")).toEqual({
      environmentVoice: "maeve",
      phoneVoice: "phone-karen",
    });
    expect(readAloudVoices(preferences, ALBERT)).toEqual({
      environmentVoice: "hugh",
      phoneVoice: "phone-karen",
    });
  });

  it("reads the agent's own phone voice when the phone reads", () => {
    const own = {
      ...preferences,
      readAloudAgentVoices: { [agentVoiceKey(ALBERT)]: { phoneVoice: "phone-daniel" } },
    };
    expect(readAloudVoices(own, ALBERT).phoneVoice).toBe("phone-daniel");
    expect(readAloudVoices(own, FIRSTMATE).phoneVoice).toBe("phone-karen");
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

  it("sets one agent's phone voice and drops it once it goes back to the phone-wide one", () => {
    const voices = withAgentVoice({ other: { phoneVoice: "phone-karen" } }, key, "phone-daniel");
    expect(voices).toEqual({
      other: { phoneVoice: "phone-karen" },
      [key]: { phoneVoice: "phone-daniel" },
    });
    expect(withAgentVoice(voices, key, undefined)).toEqual({
      other: { phoneVoice: "phone-karen" },
    });
    expect(
      withAgentVoice({ [key]: { phoneVoice: "phone-daniel" } }, key, undefined),
    ).toBeUndefined();
  });
});

describe("sanitizeAgentVoices", () => {
  it("keeps the phone voices and drops the rest, environment voices saved here before included", () => {
    expect(
      sanitizeAgentVoices({
        a: { environmentVoice: "maeve", phoneVoice: 3 },
        b: "hugh",
        c: { environmentVoice: "maeve", phoneVoice: "phone-karen" },
        d: { phoneVoice: "phone-daniel" },
      }),
    ).toEqual({ c: { phoneVoice: "phone-karen" }, d: { phoneVoice: "phone-daniel" } });
  });

  it("has nothing for a stored value that is not a record", () => {
    expect(sanitizeAgentVoices(["hugh"])).toBeUndefined();
    expect(sanitizeAgentVoices(null)).toBeUndefined();
  });
});
