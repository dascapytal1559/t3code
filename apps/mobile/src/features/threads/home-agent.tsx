import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, type PressableProps } from "react-native";

import { Menu } from "../../components/ui/Menu";
import { usePhoneAlertToggle } from "../home/usePhoneAlertToggle";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { voiceModeAtom } from "../voice-mode/voiceModeAtom";
import { readAloudSupported, requestVoiceMode, stopVoiceMode } from "../voice-mode/voiceModeStore";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadRowStatusLabel, type ThreadRowStatusValue } from "./thread-list-v2-items";
import {
  resolveThreadListV2CardHeading,
  resolveThreadListV2RowStatus,
  threadHasUnseenCompletion,
  threadListV2RowAccessibilityLabel,
  type ThreadListV2Item,
} from "./threadListV2";

/** Fork: what the home needs to draw its agent tiles and act on a press. */
export interface HomeAgentsProps {
  readonly agents: ReadonlyArray<ThreadListV2Item>;
  readonly selectedThreadKey: string | null;
  readonly projectOf: (thread: EnvironmentThreadShell) => EnvironmentProject | null;
  readonly pinningSupported: (thread: EnvironmentThreadShell) => boolean;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
}

export function homeAgentKey(agent: ThreadListV2Item) {
  return scopedThreadKey(agent.thread.environmentId, agent.thread.id);
}

/**
 * Fork: what an agent tile says about it: its name, its status, and how it reads
 * aloud. The captain wants no time on an agent: no age, and no timer beside the status.
 */
export function useHomeAgent(agent: ThreadListV2Item, project: EnvironmentProject | null) {
  const gt = useGT();
  const m = useMessages();
  const { thread, wokeAt } = agent;
  const heading = resolveThreadListV2CardHeading(thread.title, project).heading;
  const status = resolveThreadListV2RowStatus(thread);
  const woke = status === "ready" && wokeAt !== null;
  const statusEntry = threadRowStatusLabel(status, {
    goalActive: thread.goal?.status === "active",
    unread: status === "ready" && threadHasUnseenCompletion(thread),
  });
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const dismissWoke = () => {
    if (wokeAt === null) return;
    void visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt: wokeAt },
    });
  };
  const statusValue: ThreadRowStatusValue | null = woke
    ? { kind: "woke", onDismiss: dismissWoke }
    : statusEntry
      ? { kind: "run", label: statusEntry, timerStartedAt: null }
      : null;
  const runStatusText =
    statusEntry &&
    (statusEntry.label === null
      ? status === "waiting"
        ? gt({ context: "thread status" })`Waiting`
        : gt({ context: "thread status" })`Working`
      : m(statusEntry.label));
  const statusText = woke ? gt({ context: "thread came back from snooze" })`Woke` : runStatusText;
  const accessibilityLabel = threadListV2RowAccessibilityLabel(
    {
      title: heading,
      variant: "card",
      woke,
      statusLabel: runStatusText,
      timeLabel: "",
      snoozeWakeLabel: undefined,
      providerNameLabel: null,
      hasQueuedMessages: false,
      regeneratingTitle: false,
    },
    m,
  );
  return { heading, woke, statusValue, statusText, accessibilityLabel, dismissWoke } as const;
}

export type HomeAgentPresentation = ReturnType<typeof useHomeAgent>;

/**
 * Fork: an agent's touch target on the home. A tap opens its thread; a long press offers voice
 * mode (or ending it), the agent's own read-aloud voice, Alert my phone, and Unpin, which returns
 * the agent to the Workers section.
 */
export function HomeAgentPressable(props: {
  readonly agent: ThreadListV2Item;
  readonly presentation: HomeAgentPresentation;
  readonly selected: boolean;
  readonly pinningSupported: boolean;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
  readonly className?: string;
  readonly style?: PressableProps["style"];
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly children?: PressableProps["children"];
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { thread } = props.agent;
  const { accessibilityLabel, woke, dismissWoke } = props.presentation;
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  const voiceModeOn = useAtomValue(voiceModeAtom)?.threadKey === threadKey;
  const phoneAlertToggle = usePhoneAlertToggle();
  const phoneAlert = phoneAlertToggle({
    environmentId: thread.environmentId,
    threadId: thread.id,
    pinnedAgent: true,
  });
  const menuActions: MenuAction[] = [
    ...(readAloudSupported
      ? [
          voiceModeOn
            ? { id: "end-voice-mode", title: gt`End voice mode`, image: "headphones" }
            : { id: "voice-mode", title: gt`Voice mode`, image: "headphones" },
          {
            id: "voice",
            title: gt({ context: "the voice that reads aloud" })`Voice`,
            image: "waveform",
          },
        ]
      : []),
    ...(phoneAlert
      ? [
          {
            id: "phone-alert",
            title: gt`Alert my phone`,
            image: "iphone",
            state: phoneAlert.on ? ("on" as const) : ("off" as const),
          },
        ]
      : []),
    ...(props.pinningSupported
      ? [
          {
            id: "unpin",
            title: gt({ context: "verb, thread action" })`Unpin`,
            image: "pin.slash",
          },
        ]
      : []),
  ];
  const pressable = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: props.selected }}
      accessibilityActions={
        woke ? [{ name: "dismissWoke", label: gt`Dismiss Woke notification` }] : []
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "dismissWoke") dismissWoke();
      }}
      onPress={() => props.onSelectThread(thread)}
      className={props.className}
      style={props.style}
      hitSlop={props.hitSlop}
    >
      {props.children}
    </Pressable>
  );
  if (menuActions.length === 0) return pressable;
  return (
    <Menu
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      actions={menuActions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "unpin") props.onUnpinThread(thread);
        if (nativeEvent.event === "phone-alert") phoneAlert?.toggle();
        if (nativeEvent.event === "voice-mode") {
          requestVoiceMode({ environmentId: thread.environmentId, threadId: thread.id });
          props.onSelectThread(thread);
        }
        if (nativeEvent.event === "end-voice-mode") void stopVoiceMode();
        if (nativeEvent.event === "voice") {
          navigation.navigate("ThreadVoice", {
            environmentId: thread.environmentId,
            threadId: thread.id,
          });
        }
      }}
      shouldOpenOnLongPress
    >
      {pressable}
    </Menu>
  );
}
