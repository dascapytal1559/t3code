import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Platform, View } from "react-native";
import Animated, { FadeInUp, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { environmentThreadShells } from "../../state/threads";
import type { VoiceModeGestures, VoiceModeStatus } from "./voiceModeMachine";
import { voiceModeAtom, type ActiveVoiceMode } from "./voiceModeAtom";
import { VOICE_MODE_ACTION_LABEL, VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { voiceModeControls } from "./voiceModeStore";

/** The statuses in which voice mode holds the microphone open. */
export function voiceModeMicrophoneOpen(status: VoiceModeStatus): boolean {
  return status === "opening" || status === "listening";
}

/** The way out of the open microphone: keep what was said, or drop a recording still opening. */
function closeAction(gestures: VoiceModeGestures) {
  if (gestures.press === "keep") return { action: "keep", gesture: "press" } as const;
  if (gestures.triplePress === "discard") {
    return { action: "discard", gesture: "triplePress" } as const;
  }
  return null;
}

/**
 * Shown on every screen while voice mode holds the microphone open, so a headphone press never
 * opens it unseen: the thread's panel and the home bar are not on screen everywhere, and iOS keeps
 * the Live Activity out of the Dynamic Island while the app is open.
 */
export function VoiceModeListeningBanner() {
  const active = useAtomValue(voiceModeAtom);
  if (active === null || !voiceModeMicrophoneOpen(active.view.status)) return null;
  const banner = <Banner active={active} />;
  // Above native modals and sheets, such as Settings.
  return Platform.OS === "ios" ? <FullWindowOverlay>{banner}</FullWindowOverlay> : banner;
}

function Banner(props: { readonly active: ActiveVoiceMode }) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(props.active.threadRef));
  const { view } = props.active;
  const status = m(VOICE_MODE_STATUS_LABEL[view.status]);
  const agent = thread?.title ?? gt("Agent");
  const close = closeAction(view.gestures);
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-0 items-center">
      <Animated.View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        entering={FadeInUp.duration(160)}
        exiting={FadeOut.duration(120)}
        className="max-w-[320px] flex-row items-center gap-2 rounded-full border border-border bg-card py-1 pl-3 pr-1 shadow-md shadow-black/10"
        style={{ marginTop: insets.top + 4 }}
      >
        <View className="size-2 rounded-full bg-danger-foreground" />
        <Text
          className="min-w-0 shrink text-xs font-t3-medium text-foreground"
          numberOfLines={1}
          accessibilityLabel={gt("Microphone open for voice mode on {agent}: {status}", {
            agent,
            status,
          })}
        >
          {gt("{status} · {agent}", { status, agent })}
        </Text>
        {close ? (
          <Button
            label={m(VOICE_MODE_ACTION_LABEL[close.action])}
            tone="text"
            size="compact"
            onPress={() => {
              void Haptics.selectionAsync();
              voiceModeControls[close.gesture]();
            }}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}
