import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";

import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { environmentThreadShells } from "../../state/threads";
import { useComposerDraft } from "../../state/use-composer-drafts";
import { useAgentVoiceName } from "./useAgentVoice";
import type { VoiceModeAction, VoiceModeStatus } from "./voiceModeMachine";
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
 * Voice mode's button, round, at the left of an agent's message box. Pressed, voice mode starts
 * and its panel takes the message box's place.
 */
export function VoiceModeButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly threadKey: string;
}) {
  const gt = useGT();
  const hosts = useAtomValue(voiceModeHostsAtom);
  const { usesLargeControls, paddingVertical } = useComposerChrome();
  if (!hosts.has(props.threadKey)) return null;
  // As tall as the one-line message box beside it: its 44 pt controls and their padding.
  const size = (usesLargeControls ? 62 : 44) + 2 * paddingVertical;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Start voice mode")}
      onPress={() => {
        void Haptics.selectionAsync();
        requestVoiceMode(props.threadRef);
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <ComposerSurface
        animateLayout={false}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <SymbolView
          name="headphones"
          size={usesLargeControls ? 22 : 19}
          tintColorClassName="accent-foreground"
        />
      </ComposerSurface>
    </Pressable>
  );
}

/** Which voice reads this agent; pressed, it opens the agent's voice choice. */
function AgentVoiceButton(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigation = useNavigation();
  const name = useAgentVoiceName(props.threadRef);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Voice: {name}", { name })}
      accessibilityHint={gt("Chooses the voice this agent is read in")}
      hitSlop={8}
      onPress={() =>
        navigation.navigate("ThreadVoice", {
          environmentId: props.threadRef.environmentId,
          threadId: props.threadRef.threadId,
        })
      }
      className="max-w-[180px] flex-row items-center gap-1 rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-70"
    >
      <SymbolView
        name={{ ios: "waveform", android: "chat" }}
        size={11}
        tintColorClassName="accent-foreground"
        type="monochrome"
      />
      <Text className="shrink text-xs font-t3-medium text-foreground" numberOfLines={1}>
        {name}
      </Text>
    </Pressable>
  );
}

/**
 * Voice mode on an agent's thread, in the message box's place: what it is doing, the voice, the
 * reply being made, and the three headphone gestures as buttons, each labelled with what that
 * gesture does right now. Null while voice mode is elsewhere or off.
 */
export function VoiceModePanel(props: {
  readonly threadKey: string;
  /** The reply box a spoken reply is written into, shown here while the panel covers it. */
  readonly draftKey: string | null;
  readonly bottomInset: number;
  readonly contentMaxWidth: number | undefined;
  readonly onHeightChange: (height: number) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const active = useAtomValue(voiceModeAtom);
  const reply = useComposerDraft(props.draftKey).text.trim();
  if (active?.threadKey !== props.threadKey) return null;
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
      className="px-[12px]"
      style={{ paddingTop: 6, paddingBottom: props.bottomInset + 6 }}
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(120)}
      onLayout={(event) => props.onHeightChange(event.nativeEvent.layout.height)}
    >
      <View
        className="w-full gap-3 self-center rounded-3xl border border-border-subtle bg-screen p-3"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        <View className="gap-1">
          <View className="flex-row items-center gap-2.5">
            <SymbolView name="headphones" size={18} tintColorClassName="accent-foreground" />
            <Text
              accessibilityLiveRegion="polite"
              className="min-w-0 flex-1 text-sm font-t3-bold text-foreground"
              numberOfLines={1}
            >
              {m(VOICE_MODE_STATUS_LABEL[view.status])}
            </Text>
            <Button
              label={gt("End", { $context: "ends voice mode" })}
              tone="text"
              size="compact"
              accessibilityLabel={gt("End voice mode")}
              onPress={() => void stopVoiceMode()}
            />
          </View>
          <View className="flex-row items-center gap-2 pl-7">
            <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
              {detail.join(" · ")}
            </Text>
            <AgentVoiceButton threadRef={active.threadRef} />
          </View>
        </View>
        {reply.length > 0 ? (
          <ScrollView
            className="max-h-24 rounded-xl bg-subtle px-3 py-2"
            accessibilityLabel={gt("Your reply: {text}", { text: reply })}
          >
            <Text className="text-sm text-foreground">{reply}</Text>
          </ScrollView>
        ) : null}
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
  const title = thread?.title ?? gt("Agent");
  return (
    <Animated.View
      className={props.className}
      entering={FadeInDown.duration(180)}
      exiting={FadeOut.duration(120)}
    >
      <View className="flex-row items-center gap-2 rounded-2xl bg-grouped-card py-1.5 pl-3 pr-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Voice mode on {agent}: {status}", { agent: title, status })}
          accessibilityHint={gt("Opens the agent's thread")}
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
              {gt("Voice mode · {status}", { status })}
            </Text>
          </View>
        </Pressable>
        <Button
          label={gt("End", { $context: "ends voice mode" })}
          tone="text"
          size="compact"
          accessibilityLabel={gt("End voice mode")}
          onPress={() => void stopVoiceMode()}
        />
      </View>
    </Animated.View>
  );
}
