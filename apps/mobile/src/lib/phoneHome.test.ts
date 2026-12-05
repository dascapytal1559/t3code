import { describe, expect, it } from "vite-plus/test";

import { PHONE_HOMES, resolvePhoneHome } from "./phoneHome";

describe("resolvePhoneHome", () => {
  it("opens with no home until a home is picked", () => {
    expect(resolvePhoneHome(undefined)).toBe("none");
  });

  it("returns each stored choice", () => {
    for (const home of PHONE_HOMES) expect(resolvePhoneHome(home)).toBe(home);
  });

  it("falls back to no home for a value it does not know", () => {
    expect(resolvePhoneHome("pixelWorld")).toBe("none");
    expect(resolvePhoneHome(3)).toBe("none");
  });

  it("opens with no home on a phone saved on a removed home", () => {
    expect(resolvePhoneHome("seaChart")).toBe("none");
    expect(resolvePhoneHome("commandDeck")).toBe("none");
  });
});
