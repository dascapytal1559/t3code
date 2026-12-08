import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useWindowBottomSafeArea } from "../../components/ComposerSurface";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { projectIconColorClassNames } from "../../lib/projectIcon";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { dispatchRootStackReset, rootStackState } from "../../lib/root-stack-reset";
import { showRouteInPlace } from "../../native/in-place-routes";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { startOpeningDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { agentIconColor, agentIconLetter } from "../threads/AgentIcon";
import { threadRowStatusLabel } from "../threads/thread-list-v2-items";
import {
  useAgentTabHeading,
  useAgentTabs,
  type AgentTab,
  type AgentTabStatus,
} from "../threads/ThreadAgentTabs";
import { voiceModeAtom } from "../voice-mode/voiceModeAtom";
import { readAloudSupported, requestVoiceMode, stopVoiceMode } from "../voice-mode/voiceModeStore";
import {
  SEAT_HEIGHT,
  SEAT_ROW_HEIGHT,
  SEAT_WIDTH,
  SLAB_INSET,
  seatRowBottom,
} from "./bottom-nav-inset";
import { bottomNavThreadState } from "./bottom-nav-navigation";
import { BottomSlab } from "./BottomSlab";
import { launchPendingAtom, threadListSettledAtom } from "./launch-pending";
import {
  BOTTOM_NAV_AGENT_SEATS,
  bottomNavSelectedSeat,
  bottomNavShowsWorkersSeat,
  phoneThreadMenuItems,
  type BottomNavCurrent,
  type PhoneAlertMenuInput,
} from "./phone-thread-menu";
import { usePhoneAlertToggle } from "./usePhoneAlertToggle";
import { useThreadListActions } from "./useThreadListActions";

// The colours of the statuses a thread row names, as the seat's dot; a quiet status shows none.
const STATUS_DOT_CLASS_NAMES: Partial<Record<AgentTabStatus, string>> = {
  approval: "bg-warning-foreground",
  limited: "bg-warning-foreground",
  input: "bg-adaptive-indigo-600-300",
  request: "bg-adaptive-fuchsia-600-300",
  working: "bg-adaptive-sky-600-400",
  failed: "bg-danger-foreground",
  done: "bg-adaptive-emerald-600-400",
};

let navThreadKeys = 0;

function nextNavThreadKey() {
  navThreadKeys += 1;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a route key, never shown
  return `Thread-nav-${navThreadKeys}`;
}

/** Shows a thread as the nav's page in place of the one open, the way a tab bar switches. */
function useOpenNavThread() {
  const navigation = useNavigation();
  const dispatch = useWorkspaceTabControls()?.dispatch;
  return (agent: Pick<AgentTab, "environmentId" | "threadId">) => {
    const state = rootStackState(navigation);
    if (!state) return;
    const params = { environmentId: agent.environmentId, threadId: agent.threadId };
    const next = bottomNavThreadState(state, params, {
      rememberedKey: currentWorkspaceSelections().threads?.key,
      newKey: nextNavThreadKey,
    });
    showRouteInPlace(next.threadKey);
    startOpeningDetail({ name: "Thread", params });
    dispatch?.({ type: "select", tab: "threads" });
    dispatchRootStackReset(navigation, state, next.state);
  };
}

/**
 * Fork: without a home the app opens on the first agent's thread, once per launch, as soon as the
 * thread list knows it. A link or a tap that took the app past the list first wins.
 */
export function useOpenFirstAgentAtLaunch(noHome: boolean) {
  const navigation = useNavigation();
  const controls = useWorkspaceTabControls();
  const preferencesLoaded = AsyncResult.isSuccess(useAtomValue(mobilePreferencesAtom));
  const listSettled = useAtomValue(threadListSettledAtom);
  const first = useAgentTabs()[0];
  const firstKey = first?.key;
  const open = useOpenNavThread();
  /** False while the navigator has no state yet, so the launch tries again next frame. */
  const settle = useEffectEvent(() => {
    if (!appAtomRegistry.get(launchPendingAtom)) return true;
    const state = rootStackState(navigation);
    if (!state) return false;
    if (noHome && first && state.index === 0 && controls?.isTabActive("threads") === true) {
      open(first);
    }
    appAtomRegistry.set(launchPendingAtom, false);
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigates once per launch, when the thread list first learns of the first agent; cached threads can arrive before the navigator has a state
  useEffect(() => {
    if (!preferencesLoaded || (noHome && firstKey === undefined && !listSettled)) return;
    return retryEachFrame(() => settle());
  }, [noHome, preferencesLoaded, firstKey, listSettled]);
}

/** Calls `attempt` once a frame until it returns true; returns a cancel. */
function retryEachFrame(attempt: () => boolean) {
  let frame = requestAnimationFrame(function run() {
    if (!attempt()) frame = requestAnimationFrame(run);
  });
  return () => cancelAnimationFrame(frame);
}

function useUnpinAgent() {
  const { unpinThread } = useThreadListActions();
  return (agent: Pick<AgentTab, "environmentId" | "threadId">) => {
    const shell = appAtomRegistry
      .get(steadyNavigationThreadShellsAtom)
      .find(
        (thread) => thread.environmentId === agent.environmentId && thread.id === agent.threadId,
      );
    if (shell) void unpinThread(shell);
  };
}

/** Fork: "Alert my phone" for an open thread's options menu, or null where it is not offered. */
export function useThreadPhoneAlert(
  threadRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | undefined,
): PhoneAlertMenuInput | null {
  const gt = useGT();
  const agents = useAgentTabs();
  const phoneAlertToggle = usePhoneAlertToggle();
  if (threadRef === undefined) return null;
  const threadKey = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const toggle = phoneAlertToggle({
    ...threadRef,
    pinnedAgent: agents.some((agent) => agent.key === threadKey),
  });
  return toggle ? { title: gt`Alert my phone`, on: toggle.on, onPress: toggle.toggle } : null;
}

/**
 * Fork: an iPhone thread's options menu without a home: what the bottom nav's More offered before
 * its seat became Settings. `tools` are the thread's files and terminal. `workers` is false where
 * the bar's own workers mini-map opens them.
 */
export function usePhoneThreadMenuItems(
  threadRef: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | undefined,
  tools: ReadonlyArray<AppBarMenuItem>,
  options: { readonly workers: boolean },
): AppBarMenuItem[] {
  const gt = useGT();
  const agents = useAgentTabs();
  const agentHeading = useAgentTabHeading();
  const selectTab = useSelectWorkspaceTab();
  const openThread = useOpenNavThread();
  const unpin = useUnpinAgent();
  const phoneAlert = useThreadPhoneAlert(threadRef);
  const voiceMode = useAtomValue(voiceModeAtom);
  const { pinningEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const threadKey = threadRef
    ? scopedThreadKey(threadRef.environmentId, threadRef.threadId)
    : undefined;
  const openAgent = agents.find((agent) => agent.key === threadKey);
  const voiceAgent = agents.find((agent) => agent.key === voiceMode?.threadKey);
  return phoneThreadMenuItems({
    endVoiceMode: voiceMode
      ? {
          title: gt`End voice mode`,
          subtitle: voiceAgent ? agentHeading(voiceAgent).heading : undefined,
          onPress: () => void stopVoiceMode(),
        }
      : null,
    tools,
    unpin:
      openAgent && pinningEnvironmentIds.has(openAgent.environmentId)
        ? {
            title: gt({ context: "verb, thread action" })`Unpin`,
            onPress: () => unpin(openAgent),
          }
        : null,
    phoneAlert,
    workers: options.workers
      ? {
          title: gt({ context: "thread list section" })`Workers`,
          onPress: () => selectTab("threads"),
        }
      : null,
    agents: agents.slice(BOTTOM_NAV_AGENT_SEATS).map((agent) => ({
      key: agent.key,
      title: agentHeading(agent).heading,
      selected: agent.key === threadKey,
      onPress: () => openThread(agent),
    })),
  });
}

/** One seat: its lens shows behind it while it is the page above. */
function Seat(props: {
  readonly accessibilityLabel: string;
  readonly selected: boolean;
  readonly lensClassName: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={cn(
        "items-center justify-center rounded-full",
        props.selected && props.lensClassName,
      )}
      style={({ pressed }) => ({
        width: SEAT_WIDTH,
        height: SEAT_HEIGHT,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {props.children}
    </Pressable>
  );
}

function StatusDot(props: { readonly className: string | undefined }) {
  return props.className ? (
    <View className={cn("absolute -right-1 -top-1 size-2.5 rounded-full", props.className)} />
  ) : null;
}

function SymbolSeat(props: {
  readonly label: string;
  readonly symbol: AppSymbolName;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Seat
      accessibilityLabel={props.label}
      selected={props.selected}
      lensClassName="bg-foreground/7"
      onPress={props.onPress}
    >
      <SymbolView name={props.symbol} size={24} tintColorClassName="accent-foreground" />
    </Seat>
  );
}

/**
 * Fork: the iPhone's nav without a home, seats in the bottom slab: the first two agents, Usage and
 * Settings; a thread's options menu holds the rest (`phoneThreadMenuItems`). `current` is the page
 * above: Usage, Settings, a thread, or none while the launch finds the first agent or Workers shows.
 */
export function BottomNavSeats(props: { readonly current: BottomNavCurrent }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const agents = useAgentTabs();
  const agentHeading = useAgentTabHeading();
  const selectTab = useSelectWorkspaceTab();
  const openThread = useOpenNavThread();
  const voiceMode = useAtomValue(voiceModeAtom);
  const { pinningEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const unpin = useUnpinAgent();
  const phoneAlertToggle = usePhoneAlertToggle();
  const bottomSafeArea = useWindowBottomSafeArea();
  const seated = agents.slice(0, BOTTOM_NAV_AGENT_SEATS);
  const selectedSeat = bottomNavSelectedSeat(
    props.current,
    seated.map((agent) => agent.key),
  );
  const selectedKey =
    typeof selectedSeat === "object" ? (selectedSeat?.threadKey ?? null) : selectedSeat;
  const unpinTitle = gt({ context: "verb, thread action" })`Unpin`;
  const endVoiceModeTitle = gt`End voice mode`;
  const phoneAlertTitle = gt`Alert my phone`;

  // An agent's seat offers on a long press what its home tile did.
  const seatMenu = (agent: AgentTab) => {
    const phoneAlert = phoneAlertToggle({ ...agent, pinnedAgent: true });
    const runs = new Map<string, () => void>();
    const entry = (id: string, action: Omit<MenuAction, "id">, run: () => void) => {
      runs.set(id, run);
      return { id, ...action };
    };
    const actions = [
      ...(readAloudSupported
        ? [
            voiceMode?.threadKey === agent.key
              ? entry("end-voice-mode", { title: endVoiceModeTitle, image: "headphones" }, () => {
                  void stopVoiceMode();
                })
              : entry("voice-mode", { title: gt`Voice mode`, image: "headphones" }, () => {
                  requestVoiceMode({
                    environmentId: agent.environmentId,
                    threadId: agent.threadId,
                  });
                  openThread(agent);
                }),
            entry(
              "voice",
              { title: gt({ context: "the voice that reads aloud" })`Voice`, image: "waveform" },
              () =>
                navigation.navigate("ThreadVoice", {
                  environmentId: agent.environmentId,
                  threadId: agent.threadId,
                }),
            ),
          ]
        : []),
      ...(phoneAlert
        ? [
            entry(
              "phone-alert",
              { title: phoneAlertTitle, image: "iphone", state: phoneAlert.on ? "on" : "off" },
              phoneAlert.toggle,
            ),
          ]
        : []),
      ...(pinningEnvironmentIds.has(agent.environmentId)
        ? [entry("unpin", { title: unpinTitle, image: "pin.slash" }, () => unpin(agent))]
        : []),
    ];
    return { actions, runs };
  };

  const select = (key: string) => {
    if (key === selectedKey) return;
    if (key === "workers") return selectTab("threads");
    if (key === "usage" || key === "settings") return selectTab(key);
    const agent = seated.find((candidate) => candidate.key === key);
    if (agent) openThread(agent);
  };

  return (
    <View
      accessibilityRole="tablist"
      className="flex-row items-center justify-around"
      style={{
        height: SEAT_ROW_HEIGHT,
        marginBottom: seatRowBottom(bottomSafeArea),
        marginHorizontal: SLAB_INSET,
      }}
    >
      {seated.map((agent) => {
        const { heading, project } = agentHeading(agent);
        const selected = agent.key === selectedKey;
        const colors = projectIconColorClassNames(agentIconColor(project));
        const statusLabel =
          agent.status === null
            ? undefined
            : threadRowStatusLabel(agent.status === "done" ? "ready" : agent.status, {
                goalActive: agent.goalActive,
                unread: agent.status === "done",
              });
        const statusText =
          statusLabel === undefined
            ? null
            : statusLabel.label !== null
              ? m(statusLabel.label)
              : agent.status === "waiting"
                ? gt({ context: "thread status" })`Waiting`
                : gt({ context: "thread status" })`Working`;
        const dot = agent.status === null ? undefined : STATUS_DOT_CLASS_NAMES[agent.status];
        const letter = agentIconLetter(heading);
        const menu = seatMenu(agent);
        const seat = (
          <Seat
            accessibilityLabel={statusText ? `${heading}, ${statusText}` : heading}
            selected={selected}
            lensClassName={colors.background}
            onPress={() => select(agent.key)}
          >
            {selected ? (
              <View>
                <Text
                  className={cn("text-[22px] font-t3-bold", colors.text)}
                  // The bar has a fixed height, so a seat's letter keeps its size.
                  allowFontScaling={false}
                >
                  {letter}
                </Text>
                <StatusDot className={dot} />
              </View>
            ) : (
              <View
                className={cn("size-7 items-center justify-center rounded-lg", colors.background)}
              >
                <Text
                  className={cn("text-[17px] font-t3-bold", colors.text)}
                  allowFontScaling={false}
                >
                  {letter}
                </Text>
                <StatusDot className={dot} />
              </View>
            )}
          </Seat>
        );
        return menu.actions.length === 0 ? (
          <View key={agent.key}>{seat}</View>
        ) : (
          <Menu
            key={agent.key}
            actions={menu.actions}
            onPressAction={({ nativeEvent }) => menu.runs.get(nativeEvent.event)?.()}
            shouldOpenOnLongPress
          >
            {seat}
          </Menu>
        );
      })}
      {bottomNavShowsWorkersSeat(seated.length) ? (
        <SymbolSeat
          label={gt({ context: "thread list section" })`Workers`}
          symbol="person.2"
          selected={selectedKey === "workers"}
          onPress={() => select("workers")}
        />
      ) : null}
      <SymbolSeat
        label={gt({ context: "navigation tab, provider usage limits" })`Usage`}
        symbol="chart.bar.xaxis"
        selected={selectedKey === "usage"}
        onPress={() => select("usage")}
      />
      <SymbolSeat
        label={gt`Settings`}
        symbol="gearshape"
        selected={selectedKey === "settings"}
        onPress={() => select("settings")}
      />
    </View>
  );
}

/** Fork: the bottom nav on a page with no reply box: the seats in a slab of their own. */
export function BottomNav(props: { readonly current: BottomNavCurrent }) {
  return (
    <BottomSlab glass>
      <BottomNavSeats current={props.current} />
    </BottomSlab>
  );
}
