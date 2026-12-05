import { describe, expect, it } from "vite-plus/test";

import { providerClients } from "./providerClients.ts";

describe("providerClients", () => {
  it("lists Antigravity right after Grok Build", () => {
    expect(providerClients.definitions.map((definition) => definition.driverKind)).toEqual([
      "codex",
      "claudeAgent",
      "cursor",
      "antigravity",
      "fx",
      "opencode",
      "kiro",
      "muse",
      "pi",
      "acpRegistry",
    ]);
  });
});
