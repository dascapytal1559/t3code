import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";
import { useResolveClassNames } from "uniwind";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { projectIconColorClassNames } from "../../lib/projectIcon";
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
import { bottomNavThreadState } from "./bottom-nav-navigation";
import { launchPendingAtom, threadListSettledAtom } from "./launch-pending";
import {
  BOTTOM_NAV_AGENT_SEATS,
  bottomNavSelectedSeat,
  bottomNavShowsWorkersSeat,
  phoneThreadMenuItems,
  type BottomNavCurrent,
} from "./phone-thread-menu";
import type { SeatTab } from "./seat-tab-bar";
import { SeatTabBar } from "./SeatTabBar";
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

/** The native bar takes colours, not class names: an agent seat's letter and dot colours. */
function useSeatColors(seat: { agent: AgentTab; project: EnvironmentProject | null } | undefined) {
  const letter = useResolveClassNames(
    seat ? projectIconColorClassNames(agentIconColor(seat.project)).text : "",
  ).color;
  const dot = useResolveClassNames(
    seat?.agent.status ? (STATUS_DOT_CLASS_NAMES[seat.agent.status] ?? "") : "",
  ).backgroundColor;
  return {
    letter: typeof letter === "string" ? letter : undefined,
    dot: typeof dot === "string" ? dot : undefined,
  };
}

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
 * Fork: the iPhone's nav without a home, drawn by upstream's own tab bar. The first two agents,
 * Usage and Settings take its seats; a thread's options menu, top right, holds the rest (see
 * `phoneThreadMenuItems`). `current` is the page above it: Usage, Settings, a thread, or none while
 * the launch finds the first agent or the Workers page shows.
 */
export function BottomNav(props: { readonly current: BottomNavCurrent }) {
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
  const seated = agents.slice(0, BOTTOM_NAV_AGENT_SEATS);
  const presentations = seated.map((agent) => ({ agent, ...agentHeading(agent) }));
  // One per agent seat: hooks can't follow the seat count, so this follows BOTTOM_NAV_AGENT_SEATS.
  const seatColors = [useSeatColors(presentations[0]), useSeatColors(presentations[1])];
  const selectedSeat = bottomNavSelectedSeat(
    props.current,
    seated.map((agent) => agent.key),
  );
  const selectedKey =
    typeof selectedSeat === "object" ? (selectedSeat?.threadKey ?? null) : selectedSeat;
  const unpinTitle = gt("Unpin", { $context: "verb, thread action" });
  const endVoiceModeTitle = gt("End voice mode");
  const usageLabel = gt("Usage", { $context: "navigation tab, provider usage limits" });

  // An agent's seat offers on a long press what its home tile did.
  const seatMenu = (agent: AgentTab) => {
    const runs = new Map<string, () => void>();
    const entry = (id: string, action: { title: string; image: string }, run: () => void) => {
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
  const menus = new Map(seated.map((agent) => [agent.key, seatMenu(agent)]));

  const agentSeats = presentations.map(({ agent, heading }, index): SeatTab => {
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
    const colors = seatColors[index];
    return {
      key: agent.key,
      accessibilityLabel: statusText ? `${heading}, ${statusText}` : heading,
      letter: agentIconLetter(heading),
      letterColor: colors?.letter,
      dotColor: colors?.dot,
      menu: menus.get(agent.key)?.actions ?? [],
    };
  });
  const seats: SeatTab[] = [
    ...agentSeats,
    ...(bottomNavShowsWorkersSeat(seated.length)
      ? [
          {
            key: "workers",
            accessibilityLabel: gt("Workers", { $context: "thread list section" }),
            symbol: "person.2",
            menu: [],
          },
        ]
      : []),
    { key: "usage", accessibilityLabel: usageLabel, symbol: "chart.bar.xaxis", menu: [] },
    { key: "settings", accessibilityLabel: gt("Settings"), symbol: "gearshape", menu: [] },
  ];

  const select = (key: string) => {
    if (key === selectedKey) return;
    if (key === "workers") return selectTab("threads");
    if (key === "usage" || key === "settings") return selectTab(key);
    const agent = seated.find((candidate) => candidate.key === key);
    if (agent) openThread(agent);
  };

  return (
    <SeatTabBar
      seats={seats}
      selectedSeat={selectedKey}
      onSelect={select}
      onMenuAction={(seat, action) => menus.get(seat)?.runs.get(action)?.()}
    />
  );
}
