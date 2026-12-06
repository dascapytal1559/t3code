import { useAtomValue } from "@effect/atom-react";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useGT, useMessages } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { cn } from "../../lib/cn";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  VOICE_MODE_CHIP_COLLAPSED_WIDTH,
  VoiceModeChipCollapsed,
  VoiceModeChipExpanded,
} from "../voice-mode/VoiceModeChip";
import { voiceModeAgentPath } from "../voice-mode/voiceModeAgent";
import { voiceModeAtom } from "../voice-mode/voiceModeAtom";
import { CompactVoiceWaveform, DictationElapsedTime } from "./ComposerDictationControl";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { type MicrophoneChip, resolveMicrophoneChip } from "./microphoneChip";
import {
  defaultMicrophoneChipPlace,
  MICROPHONE_CHIP_HEIGHT,
  type MicrophoneChipFrame,
  type MicrophoneChipPlace,
  microphoneChipPlaceAt,
  microphoneChipTopRange,
} from "./microphoneChipPlace";
import { resolveVoiceComposerPresentation } from "./voiceInputPresentation";

const DICTATION_COLLAPSED_WIDTH = 64;
const EXPANDED_MAX_WIDTH = 280;
const IOS_BOTTOM_CHROME_CLEARANCE = 64;
const MORPH_TIMING = {
  duration: 260,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const SETTLE_TIMING = {
  duration: 200,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);

/**
 * Fork: one chip for dictation and voice mode alike, on every screen while a microphone is open, a
 * recording is written down, or voice mode is on. It sits against a side edge and can be dragged to
 * either side and any height, and stays where it was left.
 */
export function GlobalVoiceInputControl(props: {
  /** Opens an app path from outside the navigator, as a notification tap does. */
  readonly openPath: (href: string) => void;
  readonly children: ReactNode;
}) {
  const voice = useGlobalVoiceInput();
  const voiceMode = useAtomValue(voiceModeAtom);
  const [expandedSource, setExpandedSource] = useState<MicrophoneChip["source"] | null>(null);
  const chip = resolveMicrophoneChip({
    dictation: voice.state.phase,
    dictationBoxOnScreen: Boolean(voice.ownerKey && voice.focusedOwners.has(voice.ownerKey)),
    voiceMode: voiceMode?.view.status ?? null,
  });
  const expanded = chip !== null && expandedSource === chip.source;
  // A chip that reappears, or changes hands, starts collapsed.
  if (!expanded && expandedSource !== null) setExpandedSource(null);
  const setExpanded = (next: boolean) => setExpandedSource(next && chip ? chip.source : null);

  let face: { collapsed: ReactNode; expanded: ReactNode; collapsedWidth: number } | null = null;
  if (chip?.source === "voiceMode" && voiceMode) {
    face = {
      collapsed: (
        <VoiceModeChipCollapsed
          active={voiceMode}
          phase={chip.phase}
          onExpand={() => setExpanded(true)}
        />
      ),
      expanded: (
        <VoiceModeChipExpanded
          active={voiceMode}
          phase={chip.phase}
          onCollapse={() => setExpanded(false)}
          onOpenAgent={() => props.openPath(voiceModeAgentPath(voiceMode.threadRef))}
        />
      ),
      collapsedWidth: VOICE_MODE_CHIP_COLLAPSED_WIDTH,
    };
  } else if (chip?.source === "dictation") {
    face = {
      collapsed: <DictationChipCollapsed onExpand={() => setExpanded(true)} />,
      expanded: <DictationChipExpanded onCollapse={() => setExpanded(false)} />,
      collapsedWidth: DICTATION_COLLAPSED_WIDTH,
    };
  }
  const overlay = face ? (
    <MicrophoneChipShell
      expanded={expanded}
      collapsed={face.collapsed}
      collapsedWidth={face.collapsedWidth}
    >
      {face.expanded}
    </MicrophoneChipShell>
  ) : null;
  return (
    <>
      <View
        className="flex-1"
        onStartShouldSetResponderCapture={() => {
          if (expanded) setExpanded(false);
          return false;
        }}
      >
        {props.children}
      </View>
      {overlay && Platform.OS === "ios" ? (
        // Above native modals and sheets, such as Settings; the overlay is its own native window,
        // so dragging needs a gesture root of its own.
        <FullWindowOverlay>
          <GestureHandlerRootView pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {overlay}
          </GestureHandlerRootView>
        </FullWindowOverlay>
      ) : (
        overlay
      )}
    </>
  );
}

function MicrophoneChipShell(props: {
  readonly expanded: boolean;
  readonly collapsed: ReactNode;
  readonly collapsedWidth: number;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { fabSize } = useAndroidControlSizing();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const { expanded, collapsedWidth } = props;
  const frame: MicrophoneChipFrame = { width, height, insets };
  const bottomOffset =
    Platform.OS === "android"
      ? Math.max(insets.bottom, 16) + 16 + fabSize + 12
      : Math.max(insets.bottom, 12) + IOS_BOTTOM_CHROME_CLEARANCE;
  const [defaultPlace] = useState(() => defaultMicrophoneChipPlace(frame, bottomOffset));
  const restPlace =
    (AsyncResult.isSuccess(preferences) ? preferences.value.microphoneChipPlace : undefined) ??
    defaultPlace;
  // The side and height the chip rests at; the drag holds its own until it lets go.
  const restSide = useSharedValue(restPlace.side);
  const restHeight = useSharedValue(restPlace.height);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- copies the saved place to the UI thread; a press that launches the app shows the chip before preferences load
  useEffect(() => {
    restSide.set(restPlace.side);
    restHeight.set(restPlace.height);
  }, [restSide, restHeight, restPlace.side, restPlace.height]);
  const dragLeft = useSharedValue(0);
  const dragTop = useSharedValue(0);
  const settled = useSharedValue(1);
  // The side a drag in this showing put it on, ahead of the saved place catching up.
  const [movedSide, setMovedSide] = useState<MicrophoneChipPlace["side"] | null>(null);
  const side = movedSide ?? restPlace.side;
  const grab = useRef({ x: 0, y: 0 });

  const progress = useDerivedValue(() => withTiming(expanded ? 1 : 0, MORPH_TIMING));
  const expandedWidth = Math.min(width - insets.left - insets.right - 32, EXPANDED_MAX_WIDTH);
  const chipWidth = expanded ? expandedWidth : collapsedWidth;
  const range = microphoneChipTopRange(frame);
  const { left: insetLeft, right: insetRight } = insets;
  const chipStyle = useAnimatedStyle(() => {
    const chipWidthNow = interpolate(progress.value, [0, 1], [collapsedWidth, expandedWidth]);
    const restLeft = restSide.value === "left" ? insetLeft : width - insetRight - chipWidthNow;
    const restTop = range.min + restHeight.value * (range.max - range.min);
    const toRest = settled.value;
    return {
      width: chipWidthNow,
      transform: [
        { translateX: dragLeft.value + (restLeft - dragLeft.value) * toRest },
        { translateY: dragTop.value + (restTop - dragTop.value) * toRest },
      ],
    };
  });
  const collapsedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const expandedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.3, 1], [0, 1], Extrapolation.CLAMP),
  }));

  type Point = { absoluteX: number; absoluteY: number; x: number; y: number };
  const sideUnder = (left: number) => (left + chipWidth / 2 < width / 2 ? "left" : "right");
  const onDragStart = useEffectEvent((point: Point) => {
    grab.current = { x: point.x, y: point.y };
    dragLeft.set(point.absoluteX - point.x);
    dragTop.set(point.absoluteY - point.y);
    settled.set(0);
  });
  const onDragMove = useEffectEvent((point: Point) => {
    const left = point.absoluteX - grab.current.x;
    dragLeft.set(left);
    dragTop.set(point.absoluteY - grab.current.y);
    const under = sideUnder(left);
    if (under !== side) setMovedSide(under);
  });
  const onDragEnd = useEffectEvent((point: Point) => {
    const place = microphoneChipPlaceAt(
      { left: point.absoluteX - grab.current.x, top: point.absoluteY - grab.current.y, chipWidth },
      frame,
    );
    restSide.set(place.side);
    restHeight.set(place.height);
    settled.set(withTiming(1, SETTLE_TIMING));
    setMovedSide(place.side);
    void savePreferences({ microphoneChipPlace: place });
  });
  // Moves only after the finger travels, so a tap still reaches the chip's buttons.
  const [drag] = useState(() =>
    Gesture.Pan()
      .minDistance(8)
      .runOnJS(true)
      .onStart((event) => onDragStart(event))
      .onUpdate((event) => onDragMove(event))
      .onEnd((event) => onDragEnd(event)),
  );

  const onLeft = side === "left";
  return (
    <View pointerEvents="box-none" className="absolute inset-0">
      <GestureDetector gesture={drag}>
        <Animated.View
          entering={ENTERING}
          className={cn(
            "absolute left-0 top-0 border border-border bg-card shadow-md shadow-black/10",
            onLeft ? "rounded-r-full border-l-0" : "rounded-l-full border-r-0",
          )}
          style={[{ height: MICROPHONE_CHIP_HEIGHT }, chipStyle]}
        >
          <View
            className={cn("flex-1 overflow-hidden", onLeft ? "rounded-r-full" : "rounded-l-full")}
          >
            <Animated.View
              accessibilityElementsHidden={expanded}
              importantForAccessibility={expanded ? "no-hide-descendants" : "auto"}
              pointerEvents={expanded ? "none" : "auto"}
              className={cn("absolute bottom-0 top-0", onLeft ? "left-0" : "right-0")}
              style={[{ width: collapsedWidth }, collapsedStyle]}
            >
              {props.collapsed}
            </Animated.View>
            <Animated.View
              accessibilityElementsHidden={!expanded}
              importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
              pointerEvents={expanded ? "auto" : "none"}
              className={cn(
                "absolute bottom-0 top-0 flex-row items-center gap-1.5 pl-1 pr-1.5",
                onLeft ? "left-0" : "right-0",
              )}
              style={[{ width: expandedWidth }, expandedStyle]}
            >
              {props.children}
            </Animated.View>
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

function useDictationChip(gt: ReturnType<typeof useGT>) {
  const voice = useGlobalVoiceInput();
  const resolveMessage = useMessages();
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    resolveMessage,
  );
  const label = voice.label ?? gt({ context: "noun, the draft being dictated into" })`Draft`;
  return { voice, presentation, label, phase: voice.state.phase } as const;
}

function DictationChipCollapsed(props: { readonly onExpand: () => void }) {
  const gt = useGT();
  const { voice, presentation, label, phase } = useDictationChip(gt);
  return (
    <Pressable
      accessibilityLabel={gt`${{ status: presentation.statusLabel }}, dictating into ${{ destination: label }}`}
      accessibilityHint={gt`Shows dictation controls`}
      accessibilityRole="button"
      className="flex-1 flex-row items-center justify-center gap-1.5 active:opacity-70"
      hitSlop={6}
      onPress={props.onExpand}
    >
      {phase === "error" ? (
        <SymbolView
          name="exclamationmark.circle"
          size={16}
          tintColorClassName="accent-danger-foreground"
          type="monochrome"
        />
      ) : phase === "recording" ? (
        <>
          <View className="size-2 rounded-full bg-danger-foreground" />
          <DictationElapsedTime className="text-foreground" seconds={voice.elapsedSeconds} />
        </>
      ) : (
        <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
      )}
    </Pressable>
  );
}

function DictationChipExpanded(props: { readonly onCollapse: () => void }) {
  const gt = useGT();
  const { voice, presentation, label, phase } = useDictationChip(gt);
  const isError = phase === "error";
  const openSettings = isError && voice.state.errorAction === "settings";
  return (
    <>
      <Pressable
        accessibilityLabel={isError ? gt`Dismiss voice input error` : gt`Cancel dictation`}
        accessibilityRole="button"
        className="size-[30px] items-center justify-center active:opacity-70"
        onPress={voice.cancel}
      >
        <SymbolView
          name="xmark"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
      <Pressable
        accessibilityLabel={isError ? (presentation.statusLabel ?? label) : label}
        accessibilityHint={gt`Hides dictation controls`}
        accessibilityRole="button"
        className="min-w-0 flex-1 justify-center self-stretch active:opacity-70"
        onPress={props.onCollapse}
      >
        <Text
          className={cn(
            "text-xs",
            isError ? "text-danger-foreground" : "font-t3-medium text-foreground",
          )}
          numberOfLines={1}
        >
          {isError ? presentation.statusLabel : label}
        </Text>
      </Pressable>
      {phase === "recording" ? (
        <>
          <CompactVoiceWaveform audioLevels={voice.audioLevels} />
          <DictationElapsedTime className="text-foreground-muted" seconds={voice.elapsedSeconds} />
          <Pressable
            accessibilityLabel={gt`Finish dictation`}
            accessibilityRole="button"
            className="size-[30px] items-center justify-center active:opacity-70"
            onPress={voice.stop}
          >
            <View className="size-[24px] items-center justify-center rounded-full bg-primary">
              <SymbolView
                name="checkmark"
                size={12}
                weight="semibold"
                tintColorClassName="accent-primary-foreground"
                type="monochrome"
              />
            </View>
          </Pressable>
        </>
      ) : isError ? (
        voice.isAvailable ? (
          <Pressable
            accessibilityLabel={openSettings ? gt`Open microphone settings` : gt`Retry dictation`}
            accessibilityRole="button"
            className="size-[30px] items-center justify-center active:opacity-70"
            onPress={() => {
              if (!openSettings) {
                void voice.session.retry();
                return;
              }
              voice.cancel();
              void Linking.openSettings();
            }}
          >
            <SymbolView name="mic" size={16} tintColorClassName="accent-icon" />
          </Pressable>
        ) : null
      ) : (
        <View
          accessibilityLabel={presentation.statusLabel ?? undefined}
          className="size-[30px] items-center justify-center"
        >
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        </View>
      )}
    </>
  );
}
