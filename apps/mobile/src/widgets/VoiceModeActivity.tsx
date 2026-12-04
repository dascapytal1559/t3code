import { Button, HStack, Image, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import type { ComponentProps } from "react";
import {
  activityBackgroundTint,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelStyle,
  lineLimit,
  padding,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import {
  createLiveActivity,
  type LiveActivityComponent,
  type LiveActivityLayout,
} from "expo-widgets";

import type { VoiceModeStatus } from "../features/voice-mode/voiceModeMachine";

type LiveActivityEnvironment = Parameters<LiveActivityComponent<VoiceModeActivityProps>>[1];
type SymbolName = NonNullable<ComponentProps<typeof Button>["systemImage"]>;

export interface VoiceModeActivityButtonProps {
  /** What the app is asked to do when it is pressed. */
  readonly target: string;
  readonly label: string;
  readonly systemImage: SymbolName;
  /** The one press of the headphones, as the panel's middle button. */
  readonly prominent: boolean;
  /** Pressed and still under way: dimmed, and takes no second press. */
  readonly busy: boolean;
}

/** Copy arrives translated: the widget extension runs without the app's catalogs. */
export interface VoiceModeActivityProps {
  /** The agent's thread. */
  readonly title: string;
  readonly status: string;
  readonly phase: VoiceModeStatus;
  readonly buttons: ReadonlyArray<VoiceModeActivityButtonProps>;
  readonly endLabel: string;
  readonly deepLink: string | null;
}

// Widget serialization excludes module helpers; use only imported view/modifier factories.
function VoiceModeActivity(
  props: VoiceModeActivityProps,
  environment: LiveActivityEnvironment,
): LiveActivityLayout {
  "widget";

  type Foreground = Parameters<typeof foregroundStyle>[0];
  const primaryForeground = { type: "hierarchical", style: "primary" } as const;
  const secondaryForeground = { type: "hierarchical", style: "secondary" } as const;
  const monochrome =
    environment.widgetRenderingMode === "accented" || environment.widgetRenderingMode === "vibrant";
  const isLightScheme = environment.colorScheme === "light";
  // The open microphone is the one state worth a colour of its own.
  const phaseTint: Foreground =
    environment.isLuminanceReduced || monochrome
      ? primaryForeground
      : props.phase === "listening"
        ? isLightScheme
          ? "#dc2626"
          : "#f87171"
        : isLightScheme
          ? "#0d9488"
          : "#5eead4";
  // White titles need a deep fill to stay readable on the prominent button.
  const prominentTint: Foreground =
    environment.isLuminanceReduced || monochrome
      ? primaryForeground
      : props.phase === "listening"
        ? "#dc2626"
        : "#0f766e";

  const phaseSymbol = (): SymbolName => {
    switch (props.phase) {
      case "reading":
        return "speaker.wave.2.fill";
      case "paused":
        return "pause.fill";
      case "opening":
      case "listening":
        return "mic.fill";
      case "transcribing":
        return "ellipsis.bubble.fill";
      case "ready":
        return "text.bubble.fill";
      case "sending":
        return "arrow.up.circle.fill";
      case "waiting":
      default:
        return "headphones";
    }
  };
  const glyph = (systemName: SymbolName, size: number, color: Foreground) => (
    <Image systemName={systemName} modifiers={[font({ size }), foregroundStyle(color)]} />
  );
  const link = props.deepLink ? [widgetURL(props.deepLink)] : [];

  const endButton = (
    <Button
      target="end"
      label={props.endLabel}
      systemImage="xmark"
      modifiers={[
        labelStyle("iconOnly"),
        buttonStyle("bordered"),
        buttonBorderShape("circle"),
        controlSize("small"),
      ]}
    />
  );
  const actionButtons = (
    <HStack spacing={8}>
      {props.buttons.map((button) => (
        <Button
          key={button.target}
          target={button.target}
          modifiers={[
            buttonStyle(button.prominent ? "borderedProminent" : "bordered"),
            buttonBorderShape("capsule"),
            controlSize("large"),
            tint(button.prominent ? prominentTint : phaseTint),
            disabled(button.busy),
          ]}
        >
          {/* The frame goes on the label: on the button it widens the tap area, not the capsule. */}
          <HStack spacing={6} modifiers={[frame({ maxWidth: Infinity })]}>
            <Image systemName={button.systemImage} />
            <Text modifiers={[lineLimit(1)]}>{button.label}</Text>
          </HStack>
        </Button>
      ))}
    </HStack>
  );
  const heading = (
    <VStack alignment="leading" spacing={1}>
      <Text
        modifiers={[
          font({ weight: "semibold", size: 15 }),
          foregroundStyle(primaryForeground),
          lineLimit(1),
        ]}
      >
        {props.title}
      </Text>
      <Text modifiers={[font({ size: 13 }), foregroundStyle(secondaryForeground), lineLimit(1)]}>
        {props.status}
      </Text>
    </VStack>
  );

  return {
    banner: (
      <VStack
        alignment="leading"
        spacing={12}
        modifiers={[
          padding({ all: 14 }),
          activityBackgroundTint(environment.isLiquidGlassAvailable ? "clear" : null),
          ...link,
        ]}
      >
        <HStack spacing={10} alignment="center">
          {glyph(phaseSymbol(), 20, phaseTint)}
          {heading}
          <Spacer minLength={0} />
          {endButton}
        </HStack>
        {props.buttons.length > 0 ? actionButtons : null}
      </VStack>
    ),
    compactLeading: glyph("headphones", 14, phaseTint),
    compactTrailing: glyph(phaseSymbol(), 14, phaseTint),
    minimal: glyph(phaseSymbol(), 13, phaseTint),
    expandedLeading: (
      <HStack modifiers={[padding({ leading: 4, top: 4 }), ...link]}>
        {glyph(phaseSymbol(), 20, phaseTint)}
      </HStack>
    ),
    expandedCenter: <HStack modifiers={[...link]}>{heading}</HStack>,
    expandedTrailing: <HStack modifiers={[padding({ trailing: 4, top: 4 })]}>{endButton}</HStack>,
    expandedBottom:
      props.buttons.length > 0 ? (
        <HStack modifiers={[padding({ horizontal: 4, bottom: 4 })]}>{actionButtons}</HStack>
      ) : null,
  };
}

export default createLiveActivity<VoiceModeActivityProps>("VoiceModeActivity", VoiceModeActivity);
