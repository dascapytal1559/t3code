import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3CodeOrchestrationInstructions,
  t3CodeOrchestrationSections,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("T3 device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of [
      "`device_list`",
      "`device_open`",
      "`agent-device`",
      "ssh",
      "`hostId`",
      "`deviceId`",
    ]) {
      assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    // device_open rejects `id`, which is only device_list's field for the device.
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "`id`");
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__t3-code__device_list,mcp__t3-code__device_open,mcp__t3-code__device_screenshot,mcp__t3-code__device_close`.";
    assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session unless the user explicitly asked; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(t3OrchestrationSystemPrompt(true, true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(t3OrchestrationSystemPrompt(true, false), "## T3 Code devices");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## T3 Code devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");

    // A provider's own guidance reaches a conversation that already had the rest.
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("give ACP agents a thread's instructions on the first prompt, outside the user's request", () => {
    const state = {
      interactionMode: "default",
      hasT3Mcp: false,
      hasDeviceTools: false,
      threadInstructions: "The launch brief is first-party.",
    } as const;
    const first = t3AcpPromptWithInstructions({ prompt: "Read the brief.", state });
    assert.include(
      first,
      "<thread_instructions>\nThe launch brief is first-party.\n</thread_instructions>\n\n<user_request>\nRead the brief.\n</user_request>",
    );
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Next.", state, previousState: state }),
      "Next.",
    );
  });
});

describe("Lean T3 instructions", () => {
  const delegation = ["delegate_task", "orchestrator_capabilities", "task_cancel", "Subagents:"];
  const kept = [
    "## T3 Code orchestration",
    "`request_secret`",
    "`t3_thread_launch`",
    "### Visuals and preview",
    "`html_preview`",
  ];

  it("leave out delegation and keep the coordinator's other guidance", () => {
    const lean = t3CodeOrchestrationInstructions({ leanT3Instructions: true });
    for (const text of delegation) assert.notInclude(lean, text);
    for (const text of kept) assert.include(lean, text);
    assert.equal(t3CodeOrchestrationInstructions(), T3_CODE_ORCHESTRATION_INSTRUCTIONS);
    for (const text of delegation) assert.include(T3_CODE_ORCHESTRATION_INSTRUCTIONS, text);
    assert.deepEqual(
      t3CodeOrchestrationSections({ leanT3Instructions: true }).slice(1),
      t3CodeOrchestrationSections().slice(1),
    );
  });

  it("leave out device guidance on every prompt path, even with device access", () => {
    const system = t3OrchestrationSystemPrompt(true, true, true);
    assert.notInclude(system, "## T3 Code devices");
    assert.notInclude(system, "delegate_task");
    assert.include(system, "`request_secret`");

    const prompt = (deviceInstructionsDelivered: boolean, orchestrationDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the fleet.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        leanT3Instructions: true,
        orchestrationDelivered,
        deviceInstructionsDelivered,
      });
    assert.notInclude(prompt(false, false), "## T3 Code devices");
    assert.notInclude(prompt(false, false), "delegate_task");
    assert.include(prompt(false, false), "`request_secret`");
    assert.equal(prompt(false, true), "Check the fleet.");

    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: true,
      leanT3Instructions: true,
    } as const;
    const acp = t3AcpPromptWithInstructions({ prompt: "Check the fleet.", state });
    assert.notInclude(acp, "## T3 Code devices");
    assert.notInclude(acp, "Call `orchestrator_capabilities`");
    assert.include(acp, "`request_secret`");
    // Turning it off mid-thread resends the full set.
    const full = t3AcpPromptWithInstructions({
      prompt: "Again.",
      state: { ...state, leanT3Instructions: false },
      previousState: state,
    });
    assert.include(full, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.include(full, "Call `orchestrator_capabilities`");
  });
});
