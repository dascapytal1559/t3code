import { describe, expect, it } from "vite-plus/test";

import { HOME_STYLES, resolveHomeStyle } from "./homeStyle";

describe("resolveHomeStyle", () => {
  it("keeps today's tiles until a world is picked", () => {
    expect(resolveHomeStyle(undefined)).toBe("tiles");
  });

  it("returns each stored choice", () => {
    for (const style of HOME_STYLES) expect(resolveHomeStyle(style)).toBe(style);
  });

  it("falls back to the tiles for a value it does not know", () => {
    expect(resolveHomeStyle("pixelWorld")).toBe("tiles");
    expect(resolveHomeStyle(3)).toBe("tiles");
  });
});
