import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { environmentThreadShells } from "../../state/threads";
import type { VoiceModeStatus } from "./voiceModeMachine";
import { voiceModeAgentNameAtom } from "./voiceModeAgent";
import { voiceModeAtom } from "./voiceModeAtom";
import { VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { stopVoiceMode } from "./voiceModeStore";

/**
 * On the home, the agent voice mode runs on and what it is doing. Pressed, it opens the agent's
 * thread; End turns voice mode off.
 */
export function VoiceModeHomeBar(props: {
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly className?: string;
}) {
  const active = useAtomValue(voiceModeAtom);
  if (active === null) return null;
  return (
    <HomeBar
      threadRef={active.threadRef}
      status={active.view.status}
      onOpen={props.onOpen}
      className={props.className}
    />
  );
}

function HomeBar(props: {
  readonly threadRef: ScopedThreadRef;
  readonly status: VoiceModeStatus;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly className: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(props.threadRef));
  const status = m(VOICE_MODE_STATUS_LABEL[props.status]);
  const title = useAtomValue(voiceModeAgentNameAtom) ?? gt`Agent`;
  return (
    <Animated.View
      className={props.className}
      entering={FadeInDown.duration(180)}
      exiting={FadeOut.duration(120)}
    >
      <View className="flex-row items-center gap-2 rounded-2xl bg-grouped-card py-1.5 pl-3 pr-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Voice mode on ${{ agent: title }}: ${{ status }}`}
          accessibilityHint={gt`Opens the agent's thread`}
          onPress={() => {
            if (thread) props.onOpen(thread);
          }}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 py-1 active:opacity-70"
        >
          <SymbolView name="headphones" size={16} tintColorClassName="accent-foreground" />
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-t3-bold text-foreground" numberOfLines={1}>
              {title}
            </Text>
            <Text
              accessibilityLiveRegion="polite"
              className="text-xs text-foreground-muted"
              numberOfLines={1}
            >
              {gt`Voice mode · ${{ status }}`}
            </Text>
          </View>
        </Pressable>
        <Button
          label={gt({ context: "ends voice mode" })`End`}
          tone="text"
          size="compact"
          accessibilityLabel={gt`End voice mode`}
          onPress={() => void stopVoiceMode()}
        />
      </View>
    </Animated.View>
  );
}
