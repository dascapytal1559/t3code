import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import type { VoiceModeAction } from "./voiceModeMachine";
import { voiceModeAtom } from "./voiceModeAtom";
import type { RemoteCommand } from "./voiceModeSession";
import {
  requestVoiceMode,
  stopVoiceMode,
  VOICE_MODE_STATUS_LABEL,
  voiceModeControls,
  voiceModeHostsAtom,
} from "./voiceModeStore";

const ACTION: Record<VoiceModeAction, { readonly label: string; readonly icon: AppSymbolName }> = {
  reply: { label: msg("Reply", { $context: "voice mode action" }), icon: "mic" },
  keep: { label: msg("Done", { $context: "voice mode action" }), icon: "checkmark" },
  another: { label: msg("Add more", { $context: "voice mode action" }), icon: "mic" },
  resume: { label: msg("Resume", { $context: "voice mode action" }), icon: "play" },
  skip: {
    label: msg("Skip", { $context: "voice mode action" }),
    icon: { ios: "forward.end", android: "chat" },
  },
  send: { label: msg("Send", { $context: "voice mode action" }), icon: "arrow.up" },
  discard: { label: msg("Discard", { $context: "voice mode action" }), icon: "trash" },
  dropLast: {
    label: msg("Undo last", { $context: "voice mode action" }),
    icon: "arrow.uturn.backward",
  },
  replay: { label: msg("Read last", { $context: "voice mode action" }), icon: "arrow.clockwise" },
};

/** What iOS calls each control, so the line shows exactly what the headphones sent. */
const COMMAND_LABEL: Record<RemoteCommand, string> = {
  play: msg("play", { $context: "headphone control name" }),
  pause: msg("pause", { $context: "headphone control name" }),
  toggle: msg("play/pause", { $context: "headphone control name" }),
  next: msg("next track", { $context: "headphone control name" }),
  previous: msg("previous track", { $context: "headphone control name" }),
};

function GestureButton(props: {
  readonly action: VoiceModeAction | null;
  /** How the headphones ask for the same thing. */
  readonly hint: string;
  readonly primary?: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const action = props.action === null ? null : ACTION[props.action];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action ? m(action.label) : props.hint}
      accessibilityHint={props.hint}
      accessibilityState={{ disabled: action === null }}
      disabled={action === null}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      className={cn(
        "min-h-[58px] flex-1 items-center justify-center gap-1 rounded-xl px-2 py-2 active:opacity-70",
        action === null
          ? "bg-subtle opacity-40"
          : props.primary
            ? "bg-primary"
            : "bg-subtle-strong",
      )}
    >
      <View className="h-5 flex-row items-center gap-1.5">
        {action ? (
          <SymbolView
            name={action.icon}
            size={14}
            tintColorClassName={props.primary ? "accent-primary-foreground" : "accent-foreground"}
            type="monochrome"
          />
        ) : null}
        <Text
          className={cn(
            "text-sm font-t3-bold",
            action && props.primary ? "text-primary-foreground" : "text-foreground",
          )}
          numberOfLines={1}
        >
          {action ? m(action.label) : "–"}
        </Text>
      </View>
      <Text
        className={cn(
          "text-[11px]",
          action && props.primary ? "text-primary-foreground opacity-80" : "text-foreground-muted",
        )}
        numberOfLines={1}
      >
        {props.hint}
      </Text>
    </Pressable>
  );
}

/**
 * Voice mode's face above the reply box. Off, it is the button that turns it on. On, it shows
 * what voice mode is doing and the three headphone gestures as buttons, each labelled with what
 * that gesture does right now.
 */
export function VoiceModePanel(props: {
  readonly threadKey: string;
  /** Whether this thread gets the button: an agent's thread, which is a pinned one. */
  readonly offered: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const active = useAtomValue(voiceModeAtom);
  const hosts = useAtomValue(voiceModeHostsAtom);
  if (active?.threadKey !== props.threadKey) {
    if (!props.offered || !hosts.has(props.threadKey)) return null;
    return (
      <View className="mx-3 mb-2 shrink-0 flex-row justify-end">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Start voice mode")}
          hitSlop={8}
          onPress={() => requestVoiceMode(props.threadKey)}
          className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-screen px-3 py-1.5 active:opacity-70"
        >
          <SymbolView name="headphones" size={13} tintColorClassName="accent-foreground" />
          <Text className="text-xs font-t3-medium text-foreground">{gt("Voice mode")}</Text>
        </Pressable>
      </View>
    );
  }
  const { view } = active;
  const detail = [
    view.output === null ? null : view.output.name || gt("This phone"),
    view.waiting > 0
      ? gt("{count, plural, one {{count} message waiting} other {{count} messages waiting}}", {
          count: view.waiting,
        })
      : null,
    view.recordings > 1
      ? gt("{count, plural, one {{count} recording} other {{count} recordings}}", {
          count: view.recordings,
        })
      : null,
    view.lastCommand === null
      ? null
      : gt("Headphones sent {command}", { command: m(COMMAND_LABEL[view.lastCommand]) }),
  ].filter((part) => part !== null);

  return (
    <Animated.View
      className="shrink-0"
      entering={FadeInDown.duration(180)}
      exiting={FadeOut.duration(120)}
    >
      <View className="mx-3 mb-2 gap-3 rounded-xl border border-border-subtle bg-screen p-3">
        <View className="flex-row items-center gap-2.5">
          <SymbolView name="headphones" size={18} tintColorClassName="accent-foreground" />
          <View className="min-w-0 flex-1">
            <Text
              accessibilityLiveRegion="polite"
              className="text-sm font-t3-bold text-foreground"
              numberOfLines={1}
            >
              {m(VOICE_MODE_STATUS_LABEL[view.status])}
            </Text>
            {detail.length > 0 ? (
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {detail.join(" · ")}
              </Text>
            ) : null}
          </View>
          <Button
            label={gt("End", { $context: "ends voice mode" })}
            tone="text"
            size="compact"
            accessibilityLabel={gt("End voice mode")}
            onPress={() => void stopVoiceMode()}
          />
        </View>
        <View className="flex-row gap-2">
          <GestureButton
            action={view.gestures.triplePress}
            hint={gt("3 presses")}
            onPress={voiceModeControls.triplePress}
          />
          <GestureButton
            action={view.gestures.press}
            hint={gt("1 press")}
            primary
            onPress={voiceModeControls.press}
          />
          <GestureButton
            action={view.gestures.doublePress}
            hint={gt("2 presses")}
            onPress={voiceModeControls.doublePress}
          />
        </View>
        {view.problem ? (
          <Text accessibilityRole="alert" className="text-xs text-danger-foreground">
            {view.problem}
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}
