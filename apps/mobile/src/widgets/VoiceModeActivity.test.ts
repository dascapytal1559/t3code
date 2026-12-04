import type { LiveActivityLayout } from "expo-widgets";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@expo/ui/swift-ui", () => ({
  Button: "Button",
  HStack: "HStack",
  Image: "Image",
  Spacer: "Spacer",
  Text: "Text",
  VStack: "VStack",
}));

vi.mock("@expo/ui/swift-ui/modifiers", () => {
  const modifier = (value: unknown) => value;
  return {
    activityBackgroundTint: modifier,
    buttonBorderShape: modifier,
    buttonStyle: modifier,
    controlSize: modifier,
    disabled: (value: boolean) => ({ disabled: value }),
    font: modifier,
    foregroundStyle: modifier,
    frame: modifier,
    labelStyle: modifier,
    lineLimit: modifier,
    padding: modifier,
    tint: modifier,
    widgetURL: modifier,
  };
});

// Hand back the layout function so the test can render it with a chosen environment.
vi.mock("expo-widgets", () => ({
  createLiveActivity: (_name: string, layout: unknown) => layout,
}));

import { VOICE_MODE_ACTIVITY_END } from "../features/voice-mode/voiceModeActivity";
import VoiceModeActivity, { type VoiceModeActivityProps } from "./VoiceModeActivity";

const render = VoiceModeActivity as unknown as (
  props: VoiceModeActivityProps,
  environment: unknown,
) => LiveActivityLayout;

const environment = {
  colorScheme: "dark",
  isLuminanceReduced: false,
  isLiquidGlassAvailable: false,
  isStale: false,
  widgetRenderingMode: "fullColor",
};

function props(overrides: Partial<VoiceModeActivityProps>): VoiceModeActivityProps {
  return {
    title: "Albert",
    status: "Listening",
    phase: "listening",
    buttons: [
      { target: "discard", label: "Discard", systemImage: "trash", prominent: false, busy: false },
      { target: "keep", label: "Done", systemImage: "checkmark", prominent: true, busy: false },
      { target: "send", label: "Send", systemImage: "arrow.up", prominent: false, busy: false },
    ],
    endLabel: "End voice mode",
    deepLink: "t3code-fork:///threads/env-1/thread-1",
    ...overrides,
  };
}

/** Every button's target in a rendered section, in order. */
function targets(node: unknown): string[] {
  const found: string[] = [];
  JSON.stringify(node, (_key, value: unknown) => {
    if (
      typeof value === "object" &&
      value !== null &&
      "type" in value &&
      value.type === "Button" &&
      "props" in value
    ) {
      found.push((value.props as { target: string }).target);
    }
    return value;
  });
  return found;
}

describe("VoiceModeActivity", () => {
  it("puts the actions and End on the lock screen and in the expanded Dynamic Island", () => {
    const layout = render(props({}), environment);
    expect(targets(layout.banner)).toEqual([VOICE_MODE_ACTIVITY_END, "discard", "keep", "send"]);
    expect(targets(layout.expandedTrailing)).toEqual([VOICE_MODE_ACTIVITY_END]);
    expect(targets(layout.expandedBottom)).toEqual(["discard", "keep", "send"]);
  });

  it("disables a button still busy with what it was pressed for", () => {
    const layout = render(
      props({
        phase: "transcribing",
        buttons: [
          { target: "keep", label: "Done", systemImage: "hourglass", prominent: true, busy: true },
        ],
      }),
      environment,
    );
    expect(JSON.stringify(layout.banner)).toContain('{"disabled":true}');
  });

  it("shows only End while nothing else can be done", () => {
    const layout = render(props({ phase: "sending", status: "Sending", buttons: [] }), environment);
    expect(targets(layout.banner)).toEqual([VOICE_MODE_ACTIVITY_END]);
    expect(layout.expandedBottom).toBeNull();
  });
});
