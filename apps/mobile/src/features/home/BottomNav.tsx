import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { dispatchRootStackReset, rootStackState } from "../../lib/root-stack-reset";
import { showRouteInPlace } from "../../native/in-place-routes";
import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { startOpeningDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { AgentIcon } from "../threads/AgentIcon";
import { threadRowStatusLabel } from "../threads/thread-list-v2-items";
import {
  useAgentTabHeading,
  useAgentTabs,
  type AgentTab,
  type AgentTabStatus,
} from "../threads/ThreadAgentTabs";
import { voiceModeAtom } from "../voice-mode/voiceModeAtom";
import { readAloudSupported, requestVoiceMode, stopVoiceMode } from "../voice-mode/voiceModeStore";
import { BOTTOM_NAV_HEIGHT } from "./bottom-nav-inset";
import { bottomNavThreadState } from "./bottom-nav-navigation";
import { launchPendingAtom, threadListSettledAtom } from "./launch-pending";
import {
  BOTTOM_NAV_AGENT_SEATS,
  bottomNavSelectedSeat,
  bottomNavShowsWorkersSeat,
  phoneThreadMenuItems,
  type BottomNavCurrent,
} from "./phone-thread-menu";
import { useThreadListActions } from "./useThreadListActions";

// The colours of the statuses a thread row names, as a dot; a quiet status shows none.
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

function NavItem(props: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly selected: boolean;
}) {
  return (
    <View className="flex-1 items-center justify-center">
      <View
        className={cn(
          "max-w-full items-center gap-0.5 rounded-xl px-3 pb-0.5 pt-1",
          props.selected && "bg-foreground/10",
        )}
      >
        {props.icon}
        <Text
          numberOfLines={1}
          // The nav has a fixed height, so its labels keep their size.
          allowFontScaling={false}
          className={cn(
            "text-3xs",
            props.selected ? "font-t3-medium text-foreground" : "text-foreground-muted",
          )}
        >
          {props.label}
        </Text>
      </View>
    </View>
  );
}

function NavSymbol(props: { readonly name: AppSymbolName; readonly selected: boolean }) {
  return (
    <View className="h-6 w-6 items-center justify-center">
      <SymbolView
        name={props.name}
        size={20}
        type="monochrome"
        tintColorClassName={props.selected ? "accent-foreground" : "accent-foreground-muted"}
      />
    </View>
  );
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

/**
 * Fork: an iPhone thread's options menu without a home: what the bottom nav's More offered before
 * its seat became Settings. `tools` are the thread's files and terminal. `workers` is false where
 * the bar's own workers mini-map opens them.
 */
export function usePhoneThreadMenuItems(
  threadKey: string | undefined,
  tools: ReadonlyArray<AppBarMenuItem>,
  options: { readonly workers: boolean },
): AppBarMenuItem[] {
  const gt = useGT();
  const agents = useAgentTabs();
  const agentHeading = useAgentTabHeading();
  const selectTab = useSelectWorkspaceTab();
  const openThread = useOpenNavThread();
  const unpin = useUnpinAgent();
  const voiceMode = useAtomValue(voiceModeAtom);
  const { pinningEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const openAgent = agents.find((agent) => agent.key === threadKey);
  const voiceAgent = agents.find((agent) => agent.key === voiceMode?.threadKey);
  return phoneThreadMenuItems({
    endVoiceMode: voiceMode
      ? {
          title: gt("End voice mode"),
          subtitle: voiceAgent ? agentHeading(voiceAgent).heading : undefined,
          onPress: () => void stopVoiceMode(),
        }
      : null,
    tools,
    unpin:
      openAgent && pinningEnvironmentIds.has(openAgent.environmentId)
        ? {
            title: gt("Unpin", { $context: "verb, thread action" }),
            onPress: () => unpin(openAgent),
          }
        : null,
    workers: options.workers
      ? {
          title: gt("Workers", { $context: "thread list section" }),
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

/**
 * Fork: the iPhone's nav without a home. The first two agents, Usage and Settings share one row
 * at the bottom; a thread's options menu, top right, holds the rest (see `phoneThreadMenuItems`).
 * `current` is the page above it: Usage, Settings, a thread, or none while the launch finds the
 * first agent or the Workers page shows.
 */
export function BottomNav(props: {
  readonly current: BottomNavCurrent;
  /** Over a thread, whose canvas the nav continues. */
  readonly canvas?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const bottomSafeArea = useNativeLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const agents = useAgentTabs();
  const agentHeading = useAgentTabHeading();
  const selectTab = useSelectWorkspaceTab();
  const openThread = useOpenNavThread();
  const voiceMode = useAtomValue(voiceModeAtom);
  const { pinningEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const unpin = useUnpinAgent();
  const seated = agents.slice(0, BOTTOM_NAV_AGENT_SEATS);
  const selectedSeat = bottomNavSelectedSeat(
    props.current,
    seated.map((agent) => agent.key),
  );
  const threadKey = typeof selectedSeat === "object" ? (selectedSeat?.threadKey ?? null) : null;
  const workersSelected = selectedSeat === "workers";
  const workersLabel = gt("Workers", { $context: "thread list section" });
  const usageSelected = selectedSeat === "usage";
  const settingsSelected = selectedSeat === "settings";
  const unpinTitle = gt("Unpin", { $context: "verb, thread action" });
  const endVoiceModeTitle = gt("End voice mode");

  // An agent's seat offers on a long press what its home tile did.
  const seatMenu = (agent: AgentTab) => {
    const runs = new Map<string, () => void>();
    const entry = (id: string, action: Omit<MenuAction, "id">, run: () => void) => {
      runs.set(id, run);
      return { id, ...action };
    };
    const actions: MenuAction[] = [
      ...(readAloudSupported
        ? [
            voiceMode?.threadKey === agent.key
              ? entry("end-voice-mode", { title: endVoiceModeTitle, image: "headphones" }, () => {
                  void stopVoiceMode();
                })
              : entry("voice-mode", { title: gt("Voice mode"), image: "headphones" }, () => {
                  requestVoiceMode({
                    environmentId: agent.environmentId,
                    threadId: agent.threadId,
                  });
                  openThread(agent);
                }),
            entry(
              "voice",
              { title: gt("Voice", { $context: "the voice that reads aloud" }), image: "waveform" },
              () =>
                navigation.navigate("ThreadVoice", {
                  environmentId: agent.environmentId,
                  threadId: agent.threadId,
                }),
            ),
          ]
        : []),
      ...(pinningEnvironmentIds.has(agent.environmentId)
        ? [entry("unpin", { title: unpinTitle, image: "pin.slash" }, () => unpin(agent))]
        : []),
    ];
    return { actions, runs };
  };

  return (
    <View
      accessibilityRole="tablist"
      className={cn(
        "absolute inset-x-0 bottom-0 flex-row border-separator px-1",
        props.canvas ? "bg-thread-canvas" : "bg-screen",
      )}
      style={{
        height: BOTTOM_NAV_HEIGHT + bottomSafeArea,
        paddingBottom: bottomSafeArea,
        borderTopWidth: StyleSheet.hairlineWidth,
      }}
    >
      {seated.map((agent) => {
        const { heading, project } = agentHeading(agent);
        const selected = agent.key === threadKey;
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
                ? gt("Waiting", { $context: "thread status" })
                : gt("Working", { $context: "thread status" });
        const dot = agent.status === null ? undefined : STATUS_DOT_CLASS_NAMES[agent.status];
        const menu = seatMenu(agent);
        const seat = (
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel={statusText ? `${heading}, ${statusText}` : heading}
            accessibilityState={{ selected }}
            onPress={selected ? undefined : () => openThread(agent)}
            className="flex-1"
            style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
          >
            <NavItem
              label={heading}
              selected={selected}
              icon={
                <View>
                  <AgentIcon heading={heading} project={project} size="nav" />
                  {dot ? (
                    <View
                      className={cn(
                        "absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2",
                        props.canvas ? "border-thread-canvas" : "border-screen",
                        dot,
                      )}
                    />
                  ) : null}
                </View>
              }
            />
          </Pressable>
        );
        return menu.actions.length === 0 ? (
          <View key={agent.key} style={styles.slot}>
            {seat}
          </View>
        ) : (
          <Menu
            key={agent.key}
            style={styles.slot}
            actions={menu.actions}
            onPressAction={({ nativeEvent }) => menu.runs.get(nativeEvent.event)?.()}
            shouldOpenOnLongPress
          >
            {seat}
          </Menu>
        );
      })}
      {bottomNavShowsWorkersSeat(seated.length) ? (
        <Pressable
          accessibilityRole="tab"
          accessibilityLabel={workersLabel}
          accessibilityState={{ selected: workersSelected }}
          onPress={workersSelected ? undefined : () => selectTab("threads")}
          style={({ pressed }) => [styles.slot, { opacity: pressed ? 0.5 : 1 }]}
        >
          <NavItem
            label={workersLabel}
            selected={workersSelected}
            icon={<NavSymbol name="person.2" selected={workersSelected} />}
          />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel={gt("Usage", { $context: "navigation tab, provider usage limits" })}
        accessibilityState={{ selected: usageSelected }}
        onPress={usageSelected ? undefined : () => selectTab("usage")}
        style={({ pressed }) => [styles.slot, { opacity: pressed ? 0.5 : 1 }]}
      >
        <NavItem
          label={gt("Usage", { $context: "navigation tab, provider usage limits" })}
          selected={usageSelected}
          icon={<NavSymbol name="chart.bar.xaxis" selected={usageSelected} />}
        />
      </Pressable>
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel={gt("Settings")}
        accessibilityState={{ selected: settingsSelected }}
        onPress={settingsSelected ? undefined : () => selectTab("settings")}
        style={({ pressed }) => [styles.slot, { opacity: pressed ? 0.5 : 1 }]}
      >
        <NavItem
          label={gt("Settings")}
          selected={settingsSelected}
          icon={<NavSymbol name="gearshape" selected={settingsSelected} />}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({ slot: { flex: 1 } });
