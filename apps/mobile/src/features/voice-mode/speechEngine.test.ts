import { describe, expect, it } from "vite-plus/test";

import { offeredVoices, pickDefaultVoice, resolveVoice, type SpeechVoice } from "./speechEngine";

const voice = (
  name: string,
  language: string,
  quality: SpeechVoice["quality"] = "default",
): SpeechVoice => ({ id: `voice.${name}.${quality}`, name, language, quality });

const KAREN = voice("Karen", "en-AU");
const KAREN_PREMIUM = voice("Karen", "en-AU", "premium");
const SAMANTHA = voice("Samantha", "en-US");
const AVA_ENHANCED = voice("Ava", "en-US", "enhanced");
const THOMAS_PREMIUM = voice("Thomas", "fr-FR", "premium");

describe("voice choice", () => {
  it("leaves the choice to the phone when no better voice was downloaded", () => {
    expect(pickDefaultVoice([SAMANTHA, KAREN, THOMAS_PREMIUM], "en-AU")).toBeNull();
  });

  it.each([
    {
      name: "the highest quality in the language",
      voices: [KAREN, AVA_ENHANCED, KAREN_PREMIUM],
      best: KAREN_PREMIUM,
    },
    {
      name: "a better voice from another region over the region's standard one",
      voices: [KAREN, AVA_ENHANCED],
      best: AVA_ENHANCED,
    },
  ])("picks $name", ({ voices, best }) => {
    expect(pickDefaultVoice(voices, "en-AU")).toBe(best);
  });

  it("keeps the chosen voice while it is installed, and falls back once it is gone", () => {
    const installed = [KAREN, SAMANTHA, AVA_ENHANCED];
    expect(resolveVoice(installed, SAMANTHA.id, "en-AU")).toBe(SAMANTHA.id);
    expect(resolveVoice(installed, KAREN_PREMIUM.id, "en-AU")).toBe(AVA_ENHANCED.id);
    expect(resolveVoice([KAREN], null, "en-AU")).toBeNull();
  });

  it("offers the region's voices and every downloaded voice of the language, best first", () => {
    expect(
      offeredVoices([SAMANTHA, KAREN, THOMAS_PREMIUM, AVA_ENHANCED, KAREN_PREMIUM], "en-AU"),
    ).toEqual([KAREN_PREMIUM, AVA_ENHANCED, KAREN]);
  });
});
