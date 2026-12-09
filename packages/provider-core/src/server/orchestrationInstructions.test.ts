import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3CodeOrchestrationInstructions,
  t3CodeOrchestrationSections,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("T3 device instructions", () => {
  it.each([
    ["device", "## T3 Code devices"],
    ["browser", "## T3 Code browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        t3OrchestrationPrompt({
          prompt: "Check the login screen.",
          hasT3Mcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS
          : T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        t3OrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(t3OrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(t3OrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = t3AcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## T3 Code browser"), hasBrowserTools);
      assert.equal(
        t3AcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        t3AcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## T3 Code browser",
      );
    }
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
      hasBrowserTools: false,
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
    const system = t3OrchestrationSystemPrompt(true, true, true, true);
    assert.notInclude(system, "## T3 Code devices");
    assert.notInclude(system, "delegate_task");
    assert.include(system, "`request_secret`");
    assert.include(system, "## T3 Code browser");

    const prompt = (deviceInstructionsDelivered: boolean, orchestrationDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the fleet.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        hasBrowserTools: false,
        leanT3Instructions: true,
        orchestrationDelivered,
        deviceInstructionsDelivered,
        browserInstructionsDelivered: false,
      });
    assert.notInclude(prompt(false, false), "## T3 Code devices");
    assert.notInclude(prompt(false, false), "delegate_task");
    assert.include(prompt(false, false), "`request_secret`");
    assert.equal(prompt(false, true), "Check the fleet.");

    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: true,
      hasBrowserTools: false,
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
