import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import type { VoiceModeChipPhase } from "../voice-input/microphoneChip";
import type { VoiceModeGestures } from "./voiceModeMachine";
import { voiceModeAgentNameAtom } from "./voiceModeAgent";
import type { ActiveVoiceMode } from "./voiceModeAtom";
import { VOICE_MODE_ACTION_LABEL, VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { voiceModeControls } from "./voiceModeStore";

/** The folded chip's width in voice mode: room for the agent's name beside the headphones. */
export const VOICE_MODE_CHIP_COLLAPSED_WIDTH = 136;

/** The way out of the open microphone: keep what was said, or drop a recording still opening. */
function closeAction(gestures: VoiceModeGestures) {
  if (gestures.press === "keep") return { action: "keep", gesture: "press" } as const;
  if (gestures.triplePress === "discard") {
    return { action: "discard", gesture: "triplePress" } as const;
  }
  return null;
}

function useAgentName() {
  const gt = useGT();
  return useAtomValue(voiceModeAgentNameAtom) ?? gt`Agent`;
}

/**
 * The microphone chip's folded face in voice mode: headphones and the name of the agent voice mode
 * belongs to, with a red dot while it listens.
 */
export function VoiceModeChipCollapsed(props: {
  readonly active: ActiveVoiceMode;
  readonly phase: VoiceModeChipPhase;
  readonly onExpand: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const agent = useAgentName();
  const status = m(VOICE_MODE_STATUS_LABEL[props.active.view.status]);
  const busy = props.phase === "opening" || props.phase === "transcribing";
  return (
    <Pressable
      accessibilityLabel={gt`Voice mode on ${{ agent }}: ${{ status }}`}
      accessibilityHint={gt`Shows voice mode controls`}
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      className="flex-1 flex-row items-center justify-center gap-1.5 px-3 active:opacity-70"
      hitSlop={6}
      onPress={props.onExpand}
    >
      {props.phase === "listening" ? (
        <View className="size-2 rounded-full bg-danger-foreground" />
      ) : null}
      {busy ? (
        <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
      ) : (
        <SymbolView
          name="headphones"
          size={14}
          tintColorClassName="accent-foreground"
          type="monochrome"
        />
      )}
      <Text className="min-w-0 shrink text-xs font-t3-medium text-foreground" numberOfLines={1}>
        {agent}
      </Text>
    </Pressable>
  );
}

/**
 * The microphone chip opened in voice mode: what it is doing for which agent, which opens that
 * agent's thread when pressed, and the way out of an open microphone.
 */
export function VoiceModeChipExpanded(props: {
  readonly active: ActiveVoiceMode;
  readonly phase: VoiceModeChipPhase;
  readonly onCollapse: () => void;
  readonly onOpenAgent: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const agent = useAgentName();
  const { view } = props.active;
  const status = m(VOICE_MODE_STATUS_LABEL[view.status]);
  const close = closeAction(view.gestures);
  const busy = props.phase === "opening" || props.phase === "transcribing";
  return (
    <>
      <Pressable
        accessibilityHint={gt`Opens the agent's thread`}
        accessibilityRole="button"
        className="min-w-0 flex-1 flex-row items-center gap-1 self-stretch pl-2 active:opacity-70"
        onPress={() => {
          props.onCollapse();
          props.onOpenAgent();
        }}
      >
        <Text className="min-w-0 shrink text-xs font-t3-medium text-foreground" numberOfLines={1}>
          {gt`${{ status }} · ${{ agent }}`}
        </Text>
        {close === null && !busy ? (
          <SymbolView
            name="chevron.right"
            size={11}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        ) : null}
      </Pressable>
      {close ? (
        <Pressable
          accessibilityLabel={m(VOICE_MODE_ACTION_LABEL[close.action])}
          accessibilityRole="button"
          className="size-[30px] items-center justify-center active:opacity-70"
          onPress={() => {
            void Haptics.selectionAsync();
            voiceModeControls[close.gesture]();
          }}
        >
          {close.action === "keep" ? (
            <View className="size-[24px] items-center justify-center rounded-full bg-primary">
              <SymbolView
                name="checkmark"
                size={12}
                weight="semibold"
                tintColorClassName="accent-primary-foreground"
                type="monochrome"
              />
            </View>
          ) : (
            <SymbolView
              name="xmark"
              size={13}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          )}
        </Pressable>
      ) : busy ? (
        <View accessibilityLabel={status} className="size-[30px] items-center justify-center">
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        </View>
      ) : null}
    </>
  );
}
