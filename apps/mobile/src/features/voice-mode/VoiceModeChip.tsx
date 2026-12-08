import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { environmentThreadShells } from "../../state/threads";
import { type VoiceModeChipPhase, voiceModeChipEnd } from "../voice-input/microphoneChip";
import { voiceModeAgentNameAtom } from "./voiceModeAgent";
import type { ActiveVoiceMode } from "./voiceModeAtom";
import { VOICE_MODE_ACTION_LABEL, VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { stopVoiceMode, voiceModeControls } from "./voiceModeStore";

/** The folded chip's width in voice mode: room for the agent's name beside the headphones. */
export const VOICE_MODE_CHIP_COLLAPSED_WIDTH = 136;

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
 * agent's thread when pressed while the thread exists, and End or the way out of an open
 * microphone (`voiceModeChipEnd`).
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
  const busy = props.phase === "opening" || props.phase === "transcribing";
  const end = voiceModeChipEnd({ gestures: view.gestures, busy });
  const close = end.kind === "close" ? end : null;
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(props.active.threadRef));
  const label = (
    <Text className="min-w-0 shrink text-xs font-t3-medium text-foreground" numberOfLines={1}>
      {gt`${{ status }} · ${{ agent }}`}
    </Text>
  );
  return (
    <>
      {thread ? (
        <Pressable
          accessibilityHint={gt`Opens the agent's thread`}
          accessibilityRole="button"
          className="min-w-0 flex-1 flex-row items-center gap-1 self-stretch pl-2 active:opacity-70"
          onPress={() => {
            props.onCollapse();
            props.onOpenAgent();
          }}
        >
          {label}
          {end.kind === "end" ? (
            <SymbolView
              name="chevron.right"
              size={11}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          ) : null}
        </Pressable>
      ) : (
        <View className="min-w-0 flex-1 flex-row items-center self-stretch pl-2">{label}</View>
      )}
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
      ) : end.kind === "busy" ? (
        <View accessibilityLabel={status} className="size-[30px] items-center justify-center">
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        </View>
      ) : (
        <Pressable
          accessibilityLabel={gt`End voice mode`}
          accessibilityRole="button"
          className="h-[30px] items-center justify-center px-2.5 active:opacity-70"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onCollapse();
            void stopVoiceMode();
          }}
        >
          <Text className="text-xs font-t3-semibold text-foreground">
            {gt({ context: "ends voice mode" })`End`}
          </Text>
        </Pressable>
      )}
    </>
  );
}
