import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { use } from "react";
import { Pressable, View } from "react-native";

import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { BottomNavContext } from "../home/bottom-nav-inset";
import { useAgentVoiceName } from "./useAgentVoice";
import type { VoiceModeAction, VoiceModeGesture, VoiceModeStatus } from "./voiceModeMachine";
import { voiceModeAtom } from "./voiceModeAtom";
import { VOICE_MODE_DIAGNOSTICS, voiceModeDiagnostics } from "./voiceModeDiagnostics";
import { VOICE_MODE_ACTION_LABEL, VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import { headphonePressesBlocked, type RemoteCommand } from "./voiceModeSession";
import {
  requestVoiceMode,
  stopVoiceMode,
  voiceModeControls,
  voiceModeHostsAtom,
  voiceModeStartingAtom,
} from "./voiceModeStore";

/** The corners of the shelf's buttons, which the message box's top corners match under them. */
export const VOICE_MODE_CONTROL_RADIUS = 12;

const ACTION_ICON: Record<VoiceModeAction, AppSymbolName> = {
  reply: "mic",
  keep: "checkmark",
  another: "mic",
  pause: "pause",
  resume: "play",
  skip: { ios: "forward.end", android: "chat" },
  send: "arrow.up",
  discard: "trash",
  dropLast: "arrow.uturn.backward",
  replay: "arrow.clockwise",
};

/** What iOS calls each control, so the line shows exactly what the headphones sent. */
const STATUS_ICON: Record<VoiceModeStatus, AppSymbolName> = {
  waiting: "headphones",
  reading: "speaker.wave.2",
  paused: "pause",
  opening: "mic",
  listening: "circle.fill",
  transcribing: "ellipsis",
  ready: "checkmark",
  sending: "arrow.up",
};

const COMMAND_LABEL: Record<RemoteCommand, string> = {
  play: msg("play", { $context: "headphone control name" }),
  pause: msg("pause", { $context: "headphone control name" }),
  toggle: msg("play/pause", { $context: "headphone control name" }),
  next: msg("next track", { $context: "headphone control name" }),
  previous: msg("previous track", { $context: "headphone control name" }),
};

function GestureButton(props: {
  readonly action: VoiceModeAction | null;
  /** Pressed and still under way: shown in place of `action`, and pressed only once. */
  readonly busy: VoiceModeAction | null;
  /** How the headphones ask for the same thing. */
  readonly hint: string;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const busy = props.busy !== null;
  const shown = props.busy ?? props.action;
  const action =
    shown === null ? null : { label: VOICE_MODE_ACTION_LABEL[shown], icon: ACTION_ICON[shown] };
  const disabled = busy || action === null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action ? m(action.label) : props.hint}
      accessibilityHint={props.hint}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      className={cn(
        "min-h-[52px] flex-1 items-center justify-center gap-0.5 bg-foreground/7 px-2 py-1.5 active:opacity-70",
        action === null && "opacity-40",
      )}
      style={{ borderRadius: VOICE_MODE_CONTROL_RADIUS }}
    >
      <View className="h-5 flex-row items-center gap-1.5">
        {busy ? (
          // iOS draws its spinner at 20 pt only; scaled to the 13 pt icon it stands in for.
          <View className="size-[13px] items-center justify-center">
            <AppActivityIndicator
              size="small"
              colorClassName="accent-foreground"
              style={{ transform: [{ scale: 0.7 }] }}
            />
          </View>
        ) : action ? (
          <SymbolView
            name={action.icon}
            size={13}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        ) : null}
        <Text className="text-sm font-t3-bold text-foreground" numberOfLines={1}>
          {action ? m(action.label) : "–"}
        </Text>
      </View>
      <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
        {props.hint}
      </Text>
    </Pressable>
  );
}

/**
 * Voice mode's headphones on an agent's message box: round, left of the box, or the box's first
 * control in the iPhone's bottom slab. Pressed, voice mode starts, and its shelf opens above the
 * box; pressed again, it ends. Tinted while voice mode is on here.
 */
export function VoiceModeButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly threadKey: string;
}) {
  const gt = useGT();
  const hosts = useAtomValue(voiceModeHostsAtom);
  const on = useAtomValue(voiceModeAtom)?.threadKey === props.threadKey;
  const starting = useAtomValue(voiceModeStartingAtom) === props.threadKey && !on;
  const inSlab = use(BottomNavContext) != null;
  const { usesLargeControls, paddingVertical } = useComposerChrome();
  if (!hosts.has(props.threadKey)) return null;
  const icon = starting ? (
    <AppActivityIndicator size="small" colorClassName="accent-primary" />
  ) : (
    <SymbolView
      name="headphones"
      size={usesLargeControls ? 22 : inSlab ? 20 : 19}
      tintColorClassName={on ? "accent-primary" : inSlab ? "accent-icon" : "accent-foreground"}
    />
  );
  const pressable = {
    accessibilityRole: "button",
    accessibilityLabel: on ? gt("End voice mode") : gt("Start voice mode"),
    accessibilityState: { disabled: starting, busy: starting },
    disabled: starting,
    onPress: () => {
      void Haptics.selectionAsync();
      if (on) void stopVoiceMode();
      else requestVoiceMode(props.threadRef);
    },
  } as const;
  if (inSlab) {
    return (
      <Pressable
        {...pressable}
        className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
      >
        {icon}
      </Pressable>
    );
  }
  // As tall as the one-line message box beside it: its 44 pt controls and their padding.
  const size = (usesLargeControls ? 62 : 44) + 2 * paddingVertical;
  return (
    <Pressable {...pressable} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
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
        {icon}
      </ComposerSurface>
    </Pressable>
  );
}

/** The agent's voice and voice mode's action sounds, behind one button on the status line. */
function VoiceModeSettingsMenu(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigation = useNavigation();
  const voiceName = useAgentVoiceName(props.threadRef);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const soundsOn = !(
    AsyncResult.isSuccess(preferences) && preferences.value.voiceModeCuesMuted === true
  );
  return (
    <Menu
      title={gt("Voice mode")}
      actions={[
        {
          id: "voice",
          title: gt("Voice: {name}", { name: voiceName }),
          subtitle: gt("Chooses the voice this agent is read in"),
          image: "waveform",
        },
        {
          id: "sounds",
          title: gt("Action sounds"),
          subtitle: gt("The short sounds voice mode plays when it starts, records, sends or skips"),
          image: soundsOn ? "speaker.wave.2" : "speaker.slash",
          state: soundsOn ? "on" : "off",
        },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "voice") {
          navigation.navigate("ThreadVoice", {
            environmentId: props.threadRef.environmentId,
            threadId: props.threadRef.threadId,
          });
        } else if (nativeEvent.event === "sounds") {
          void Haptics.selectionAsync();
          void savePreferences({ voiceModeCuesMuted: soundsOn });
        }
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Voice mode settings")}
        hitSlop={8}
        className="size-8 items-center justify-center rounded-full active:opacity-70"
      >
        <SymbolView
          name="chevron.down"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </Menu>
  );
}

/**
 * Voice mode's shelf above an agent's message box: what it is doing, a menu for the voice and its
 * sounds, and the three headphone gestures as buttons, each labelled with what that gesture does
 * right now. What you say lands in the box below as text you can edit. Null while voice mode is
 * elsewhere or off.
 */
export function VoiceModeShelf(props: { readonly threadKey: string }) {
  const gt = useGT();
  const m = useMessages();
  const active = useAtomValue(voiceModeAtom);
  if (active?.threadKey !== props.threadKey) return null;
  const { view } = active;
  const busyIn = (gesture: VoiceModeGesture) =>
    view.busy?.gesture === gesture ? view.busy.action : null;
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
    // The diagnostics list every control received, this one among them.
    view.lastCommand === null || VOICE_MODE_DIAGNOSTICS
      ? null
      : gt("Headphones sent {command}", { command: m(COMMAND_LABEL[view.lastCommand]) }),
  ].filter((part) => part !== null);

  return (
    <View className="gap-2">
      <View className="gap-1">
        <View className="min-h-8 flex-row items-center gap-2">
          <View className="size-5 items-center justify-center">
            <SymbolView
              name={STATUS_ICON[view.status]}
              size={view.status === "listening" ? 9 : 14}
              tintColorClassName={
                view.status === "listening" ? "accent-danger-foreground" : "accent-primary"
              }
              type="monochrome"
            />
          </View>
          <Text
            accessibilityLiveRegion="polite"
            className="shrink-0 text-sm font-t3-bold text-foreground"
            numberOfLines={1}
          >
            {m(VOICE_MODE_STATUS_LABEL[view.status])}
          </Text>
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
            {detail.join(" · ")}
          </Text>
          <VoiceModeSettingsMenu threadRef={active.threadRef} />
          <Button
            label={gt("End", { $context: "ends voice mode" })}
            tone="text"
            size="compact"
            accessibilityLabel={gt("End voice mode")}
            onPress={() => void stopVoiceMode()}
          />
        </View>
        {VOICE_MODE_DIAGNOSTICS ? (
          <Text className="pl-7 text-xs text-foreground-muted" selectable>
            {voiceModeDiagnostics(view)}
          </Text>
        ) : null}
        {headphonePressesBlocked(view.input) ? (
          <Text accessibilityRole="alert" className="pl-7 text-xs text-warning-foreground">
            {gt(
              "Your headphones' presses don't work while they record. Use the buttons here or on the lock screen.",
            )}
          </Text>
        ) : null}
      </View>
      <View className="flex-row gap-2">
        <GestureButton
          action={view.gestures.triplePress}
          busy={busyIn("triplePress")}
          hint={gt("3 presses")}
          onPress={voiceModeControls.triplePress}
        />
        <GestureButton
          action={view.gestures.press}
          busy={busyIn("press")}
          hint={gt("1 press")}
          onPress={voiceModeControls.press}
        />
        <GestureButton
          action={view.gestures.doublePress}
          busy={busyIn("doublePress")}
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
  );
}
