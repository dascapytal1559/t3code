import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Modal, Pressable, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useLaunchingThreads } from "../../state/use-pending-new-tasks";
import { HomeScreen } from "../home/HomeScreen";
import { useHomeListRowProps } from "../home/HomeRouteScreen";
import { useOpenWorkspaceDetail } from "../layout/useOpenWorkspaceDetail";
import { useCoordinatorCrew } from "./WorkersMiniMap";
import { workersListHeight } from "./workers-drop-down";

const OPEN_MS = 260;
const CLOSE_MS = 200;
// A drag up past this closes the panel; a shorter one springs it back.
const CLOSE_DRAG = 64;

/**
 * Fork: a coordinator's workers, dropping from the top of its thread over a dimmed page. The list
 * is the Workers page's own, scoped to this coordinator's crew. Tapping a row closes the panel and
 * opens that worker over the coordinator, so Back returns here. Tap outside, the close button or a
 * drag up closes it.
 */
export function WorkersDropDown(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  /** The panel finished closing; the owner unmounts it. */
  readonly onClosed: () => void;
}) {
  const gt = useGT();
  const openDetail = useOpenWorkspaceDetail();
  const crew = useCoordinatorCrew(props.environmentId, props.threadId);
  const threads = useLaunchingThreads(useAtomValue(steadyNavigationThreadShellsAtom));
  const members = crew?.members ?? [];
  const scope = new Set(members.map((member) => scopedThreadKey(member.environmentId, member.id)));
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const closing = useRef(false);
  const afterClose = useRef<(() => void) | null>(null);
  const finishClose = () => {
    props.onClosed();
    afterClose.current?.();
  };
  const close = (then?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    afterClose.current = then ?? null;
    progress.set(
      withTiming(0, { duration: CLOSE_MS }, (finished) => {
        if (finished) scheduleOnRN(finishClose);
      }),
    );
  };
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) =>
    close(() => openDetail({ name: "Thread", params }));
  const { rowProps } = useHomeListRowProps(selectThreadRoute);
  const selectThread = (thread: EnvironmentThreadShell) =>
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });

  const onDragEnd = useEffectEvent((translationY: number, velocityY: number) => {
    if (translationY < -CLOSE_DRAG || velocityY < -800) close();
    else drag.set(withTiming(0, { duration: CLOSE_MS }));
  });
  const [dragToClose] = useState(() =>
    Gesture.Pan()
      .runOnJS(true)
      .activeOffsetY([-8, 8])
      .onUpdate((event) => drag.set(event.translationY))
      .onEnd((event) => onDragEnd(event.translationY, event.velocityY)),
  );

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onShow={() => progress.set(withTiming(1, { duration: OPEN_MS }))}
      onRequestClose={() => close()}
    >
      <GestureHandlerRootView className="flex-1">
        {/* A Modal is its own native hierarchy; the presenting screen's insets include its bar. */}
        <SafeAreaProvider style={{ flex: 1 }}>
          <WorkersPanel
            progress={progress}
            drag={drag}
            rows={members.length}
            contentHeight={members.length === 0 ? null : contentHeight}
            onClose={() => close()}
            header={
              <View className="h-[52px] flex-row items-center gap-2 px-screen-edge">
                <Text className="flex-1 text-lg font-t3-bold text-foreground" numberOfLines={1}>
                  {gt({ context: "thread list section" })`Workers`}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Close workers`}
                  onPress={() => close()}
                  hitSlop={8}
                  className="size-9 items-center justify-center rounded-full bg-foreground/10"
                  style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
                >
                  <SymbolView
                    name="xmark"
                    size={14}
                    weight="semibold"
                    type="monochrome"
                    tintColorClassName="accent-foreground-muted"
                  />
                </Pressable>
              </View>
            }
            handle={<DragHandle gesture={dragToClose} label={gt`Drag up to close workers`} />}
          >
            {members.length === 0 ? (
              <View className="flex-1 items-center justify-center px-8">
                <Text className="text-center text-sm text-foreground-muted">
                  {gt`No workers yet`}
                </Text>
              </View>
            ) : (
              <HomeScreen
                {...rowProps}
                presentation="sheet"
                scopeThreadKeys={scope}
                threads={threads}
                pendingTasks={[]}
                searchQuery=""
                selectedEnvironmentId={null}
                selectedProjectKey={null}
                onSelectThread={selectThread}
                onContentHeightChange={setContentHeight}
                noticeClearance={0}
                visible
              />
            )}
          </WorkersPanel>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** The dimmed page and the panel over it, sized from the Modal's own safe area. */
function WorkersPanel(props: {
  readonly progress: SharedValue<number>;
  readonly drag: SharedValue<number>;
  readonly rows: number;
  /** The list's laid-out content height; null until it reports one. */
  readonly contentHeight: number | null;
  readonly onClose: () => void;
  readonly header: ReactNode;
  readonly handle: ReactNode;
  /** The list. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { progress, drag } = props;
  const listHeight = workersListHeight({
    rows: props.rows,
    contentHeight: props.contentHeight,
    windowHeight,
  });
  const panelHeight = insets.top + 52 + listHeight + 28;
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (progress.get() - 1) * panelHeight + Math.min(0, drag.get()) }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  return (
    <>
      <Animated.View className="absolute inset-0 bg-backdrop" style={backdropStyle}>
        <Pressable
          className="flex-1"
          accessibilityRole="button"
          accessibilityLabel={gt`Close workers`}
          onPress={props.onClose}
        />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        className="absolute inset-x-0 top-0 overflow-hidden rounded-b-3xl bg-screen"
        style={[{ height: panelHeight, paddingTop: insets.top }, panelStyle]}
      >
        {props.header}
        <View style={{ height: listHeight }}>{props.children}</View>
        {props.handle}
      </Animated.View>
    </>
  );
}

function DragHandle(props: {
  readonly gesture: ReturnType<typeof Gesture.Pan>;
  readonly label: string;
}) {
  return (
    <GestureDetector gesture={props.gesture}>
      <View accessible accessibilityLabel={props.label} className="h-7 items-center justify-center">
        <View className="h-[5px] w-10 rounded-full bg-foreground/20" />
      </View>
    </GestureDetector>
  );
}
