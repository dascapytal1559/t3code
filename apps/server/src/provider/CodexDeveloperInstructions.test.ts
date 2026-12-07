import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([{ browser: true, device: true }])(
      "keeps every entry within Codex's per-entry cap with tools %j",
      (availability) => {
        const context = buildCodexAdditionalContext(runtime, availability);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});

describe("Codex lean T3 instructions", () => {
  it("leaves device, delegation and PR guidance out of a lean coordinator's context", () => {
    const text = (leanT3Instructions: boolean) =>
      Object.values(
        buildCodexAdditionalContext(
          { model: "gpt-6.1-sol" },
          { browser: true, device: true, leanT3Instructions },
        ),
      )
        .map((entry) => entry.value)
        .join("\n");
    const full = text(false);
    const lean = text(true);
    for (const block of ["## T3 Code devices", "delegate_task", "<pull_request_linking>"]) {
      NodeAssert.ok(full.includes(block), block);
      NodeAssert.ok(!lean.includes(block), block);
    }
    for (const kept of ["<runtime_info>", "### Visuals and preview", "`request_secret`"]) {
      NodeAssert.ok(lean.includes(kept), kept);
    }
  });
});
