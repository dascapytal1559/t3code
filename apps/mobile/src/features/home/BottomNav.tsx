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
import { useThreadListActions } from "./useThreadListActions";

/** The agents with a seat of their own; the rest are under More. */
const AGENT_SEATS = 2;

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

/** A thread's app bar items as menu actions, with ids apart from the nav's own. */
function threadMenuActions(
  items: ReadonlyArray<AppBarMenuItem>,
  runs: Map<string, () => void>,
): MenuAction[] {
  return items.map((item) => {
    const id = `thread:${item.id}`;
    if ("items" in item) {
      return {
        id,
        title: item.title ?? "",
        image: item.icon,
        displayInline: item.inline,
        subactions: threadMenuActions(item.items, runs),
      };
    }
    runs.set(id, item.onPress);
    return {
      id,
      title: item.title,
      subtitle: item.subtitle,
      image: item.icon,
      state: item.selected ? "on" : undefined,
      attributes: { disabled: item.disabled, destructive: item.destructive },
    };
  });
}

/**
 * Fork: the iPhone's nav without a home. The first two agents, Usage and More share one row at
 * the bottom. More holds the rest: Workers, the other agents, the open thread's files, terminal
 * and Unpin, and Settings. `current` is the page above it: Usage, a More page, a thread, or none
 * while the launch finds the first agent.
 */
export function BottomNav(props: {
  readonly current: "usage" | "more" | { readonly threadKey: string } | null;
  /** The open thread's files and terminal. */
  readonly threadActions?: ReadonlyArray<AppBarMenuItem>;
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
  const { unpinThread } = useThreadListActions();
  const seated = agents.slice(0, AGENT_SEATS);
  const threadKey =
    props.current !== null && typeof props.current === "object" ? props.current.threadKey : null;
  const openAgent = agents.find((agent) => agent.key === threadKey);
  const usageSelected = props.current === "usage";
  const moreSelected =
    props.current !== null && !usageSelected && !seated.some((agent) => agent.key === threadKey);

  const unpin = (agent: AgentTab) => {
    const shell = appAtomRegistry
      .get(steadyNavigationThreadShellsAtom)
      .find(
        (thread) => thread.environmentId === agent.environmentId && thread.id === agent.threadId,
      );
    if (shell) void unpinThread(shell);
  };
  const unpinTitle = gt("Unpin", { $context: "verb, thread action" });
  const endVoiceModeTitle = gt("End voice mode");

  const moreRuns = new Map<string, () => void>();
  const moreEntry = (id: string, action: Omit<MenuAction, "id">, run: () => void) => {
    moreRuns.set(id, run);
    return { id, ...action };
  };
  const voiceAgent = agents.find((agent) => agent.key === voiceMode?.threadKey);
  const openThreadActions = [
    ...threadMenuActions(props.threadActions ?? [], moreRuns),
    ...(openAgent && pinningEnvironmentIds.has(openAgent.environmentId)
      ? [moreEntry("unpin", { title: unpinTitle, image: "pin.slash" }, () => unpin(openAgent))]
      : []),
  ];
  const moreActions: MenuAction[] = [
    ...(voiceMode
      ? [
          moreEntry(
            "end-voice-mode",
            {
              title: endVoiceModeTitle,
              subtitle: voiceAgent ? agentHeading(voiceAgent).heading : undefined,
              image: "headphones",
            },
            () => void stopVoiceMode(),
          ),
        ]
      : []),
    {
      id: "places",
      title: "",
      displayInline: true,
      subactions: [
        moreEntry(
          "workers",
          { title: gt("Workers", { $context: "thread list section" }), image: "person.2" },
          () => selectTab("threads"),
        ),
        ...agents.slice(AGENT_SEATS).map((agent) =>
          moreEntry(
            `agent:${agent.key}`,
            {
              title: agentHeading(agent).heading,
              image: "text.bubble",
              state: agent.key === threadKey ? "on" : undefined,
            },
            () => openThread(agent),
          ),
        ),
      ],
    },
    ...(openThreadActions.length > 0
      ? [{ id: "thread", title: "", displayInline: true, subactions: openThreadActions }]
      : []),
    moreEntry("settings", { title: gt("Settings"), image: "gearshape" }, () =>
      selectTab("settings"),
    ),
  ];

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
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt("More", { $context: "bottom nav: workers, tools and settings" })}
        style={styles.slot}
        actions={moreActions}
        onPressAction={({ nativeEvent }) => moreRuns.get(nativeEvent.event)?.()}
      >
        <NavItem
          label={gt("More", { $context: "bottom nav: workers, tools and settings" })}
          selected={moreSelected}
          icon={<NavSymbol name="ellipsis" selected={moreSelected} />}
        />
      </Menu>
    </View>
  );
}

const styles = StyleSheet.create({ slot: { flex: 1 } });
