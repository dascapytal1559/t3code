import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { environmentThreadShells } from "../../state/threads";
import type { MicrophoneChip } from "../voice-input/microphoneChip";
import type { VoiceModeGestures } from "./voiceModeMachine";
import type { ActiveVoiceMode } from "./voiceModeAtom";
import { VOICE_MODE_ACTION_LABEL, VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { voiceModeControls } from "./voiceModeStore";

type VoiceModeChipPhase = Extract<MicrophoneChip, { source: "voiceMode" }>["phase"];

/** The way out of the open microphone: keep what was said, or drop a recording still opening. */
function closeAction(gestures: VoiceModeGestures) {
  if (gestures.press === "keep") return { action: "keep", gesture: "press" } as const;
  if (gestures.triplePress === "discard") {
    return { action: "discard", gesture: "triplePress" } as const;
  }
  return null;
}

function useAgentName(active: ActiveVoiceMode) {
  const gt = useGT();
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(active.threadRef));
  return thread?.title ?? gt`Agent`;
}

/** The microphone chip's folded face in voice mode: a red dot and headphones while it listens. */
export function VoiceModeChipCollapsed(props: {
  readonly active: ActiveVoiceMode;
  readonly phase: VoiceModeChipPhase;
  readonly onExpand: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const agent = useAgentName(props.active);
  const status = m(VOICE_MODE_STATUS_LABEL[props.active.view.status]);
  return (
    <Pressable
      accessibilityLabel={gt`Voice mode on ${{ agent }}: ${{ status }}`}
      accessibilityHint={gt`Shows voice mode controls`}
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      className="flex-1 flex-row items-center justify-center gap-1.5 active:opacity-70"
      hitSlop={6}
      onPress={props.onExpand}
    >
      {props.phase === "listening" ? (
        <>
          <View className="size-2 rounded-full bg-danger-foreground" />
          <SymbolView
            name="headphones"
            size={14}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </>
      ) : (
        <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
      )}
    </Pressable>
  );
}

/** The microphone chip opened in voice mode: what it is doing for which agent, and the way out. */
export function VoiceModeChipExpanded(props: {
  readonly active: ActiveVoiceMode;
  readonly onCollapse: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const agent = useAgentName(props.active);
  const { view } = props.active;
  const status = m(VOICE_MODE_STATUS_LABEL[view.status]);
  const close = closeAction(view.gestures);
  return (
    <>
      <Pressable
        accessibilityHint={gt`Hides voice mode controls`}
        accessibilityRole="button"
        className="min-w-0 flex-1 justify-center self-stretch pl-2 active:opacity-70"
        onPress={props.onCollapse}
      >
        <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
          {gt`${{ status }} · ${{ agent }}`}
        </Text>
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
      ) : (
        <View accessibilityLabel={status} className="size-[30px] items-center justify-center">
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        </View>
      )}
    </>
  );
}
