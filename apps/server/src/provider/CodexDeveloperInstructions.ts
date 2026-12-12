import type { AgentFeedbackMode } from "@t3tools/contracts";
import type { V2TurnStartParams__AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";

import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  t3CodeOrchestrationSections,
} from "@t3tools/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface T3CodeToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  /** Fork: no device, delegation or PR-linking guidance; see the runtime policy. */
  readonly leanT3Instructions?: boolean;
}

const normalizeAvailability = (
  availability: boolean | T3CodeToolAvailability,
): T3CodeToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: T3CodeToolAvailability): string =>
  [
    tools.browser ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | T3CodeToolAvailability = true,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const lean = availability.leanT3Instructions === true;
  const tools = toolInstructions({ ...availability, device: availability.device && !lean });
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      t3CodeOrchestrationSections({
        ...(availability.nativeSubagents === undefined
          ? {}
          : { nativeSubagents: availability.nativeSubagents }),
        leanT3Instructions: lean,
        themeRouting: true,
      }).map((section, index) => [
        `t3_code_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    t3_code_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({
        harness: "Codex",
        ...runtime,
        ...(lean ? { pullRequestLinking: false } : {}),
      }),
    },
    ...(tools ? { t3_code_tools: { kind: "application", value: tools } } : {}),
  };
}

const utf8 = new TextEncoder();

/** Splits on code points, preferring a line break, so each entry stays under Codex's cap. */
function splitForAdditionalContext(text: string): ReadonlyArray<string> {
  const chunks: Array<string> = [];
  let chunk = "";
  let bytes = 0;
  for (const codePoint of text) {
    const size = utf8.encode(codePoint).length;
    while (bytes + size > CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES) {
      const lineBreak = chunk.lastIndexOf("\n");
      const cut = lineBreak > 0 ? lineBreak + 1 : chunk.length;
      chunks.push(chunk.slice(0, cut));
      chunk = chunk.slice(cut);
      bytes = utf8.encode(chunk).length;
    }
    chunk += codePoint;
    bytes += size;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}

/** A thread's bound instructions, as developer context that survives compaction with T3's own. */
export function buildCodexThreadInstructionsContext(
  instructions: string,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  return Object.fromEntries(
    splitForAdditionalContext(instructions).map((value, index) => [
      `t3_thread_instructions_${String(index + 1).padStart(2, "0")}`,
      { kind: "application" as const, value },
    ]),
  );
}
