import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { readAloudSupported, requestVoiceMode } from "../voice-mode/voiceModeStore";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentIcon } from "./AgentIcon";
import {
  ThreadRowStatus,
  threadRowStatusLabel,
  type ThreadRowStatusValue,
} from "./thread-list-v2-items";
import {
  resolveThreadListV2CardHeading,
  resolveThreadListV2RowStatus,
  threadHasUnseenCompletion,
  threadListV2RowAccessibilityLabel,
  type ThreadListV2AgentTilesListItem,
} from "./threadListV2";

type Agent = ThreadListV2AgentTilesListItem["agents"][number];

/**
 * Fork: the home's whitelisted agents, two square tiles to a row. An agent is a pinned thread
 * that is not crew; unpinning it from its tile's menu returns it to the Workers section.
 */
export function ThreadListV2AgentTiles(props: {
  readonly agents: ThreadListV2AgentTilesListItem["agents"];
  readonly pane: "screen" | "sidebar";
  readonly selectedThreadKey: string | null;
  readonly projectOf: (thread: EnvironmentThreadShell) => EnvironmentProject | null;
  readonly pinningSupported: (thread: EnvironmentThreadShell) => boolean;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
}) {
  const rows: Agent[][] = [];
  for (let index = 0; index < props.agents.length; index += 2) {
    rows.push(props.agents.slice(index, index + 2));
  }
  return (
    <View className={cn("gap-3 pb-1 pt-2", props.pane === "sidebar" ? "px-3" : "px-5")}>
      {rows.map((row) => (
        <View key={row.map(agentKey).join(" ")} className="flex-row gap-3">
          {row.map((agent) => (
            <AgentTile
              key={agentKey(agent)}
              agent={agent}
              pane={props.pane}
              selected={agentKey(agent) === props.selectedThreadKey}
              project={props.projectOf(agent.thread)}
              pinningSupported={props.pinningSupported(agent.thread)}
              onSelectThread={props.onSelectThread}
              onUnpinThread={props.onUnpinThread}
            />
          ))}
          {row.length === 1 ? <View className="flex-1" /> : null}
        </View>
      ))}
    </View>
  );
}

function agentKey(agent: Agent) {
  return `${agent.thread.environmentId}:${agent.thread.id}`;
}

function AgentTile(props: {
  readonly agent: Agent;
  readonly pane: "screen" | "sidebar";
  readonly selected: boolean;
  readonly project: EnvironmentProject | null;
  readonly pinningSupported: boolean;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread, wokeAt } = props.agent;
  const heading = resolveThreadListV2CardHeading(thread.title, props.project).heading;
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
  // The captain wants no time on a tile: no age, and no timer beside the status.
  const statusValue: ThreadRowStatusValue | null = woke
    ? { kind: "woke", onDismiss: dismissWoke }
    : statusEntry
      ? { kind: "run", label: statusEntry, timerStartedAt: null }
      : null;
  const accessibilityLabel = threadListV2RowAccessibilityLabel(
    {
      title: heading,
      variant: "card",
      woke,
      statusLabel:
        statusEntry &&
        (statusEntry.label === null
          ? status === "waiting"
            ? gt("Waiting", { $context: "thread status" })
            : gt("Working", { $context: "thread status" })
          : m(statusEntry.label)),
      timeLabel: "",
      snoozeWakeLabel: undefined,
      providerNameLabel: null,
      hasQueuedMessages: false,
      regeneratingTitle: false,
    },
    m,
  );
  const menuActions: MenuAction[] = [
    ...(readAloudSupported
      ? [{ id: "voice-mode", title: gt("Voice mode"), image: "headphones" }]
      : []),
    ...(props.pinningSupported
      ? [
          {
            id: "unpin",
            title: gt("Unpin", { $context: "verb, thread action" }),
            image: "pin.slash",
          },
        ]
      : []),
  ];
  const tile = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: props.selected }}
      accessibilityActions={
        woke ? [{ name: "dismissWoke", label: gt("Dismiss Woke notification") }] : []
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "dismissWoke") dismissWoke();
      }}
      onPress={() => props.onSelectThread(thread)}
      className={cn(
        "aspect-square items-center justify-center gap-3 rounded-3xl p-4",
        props.pane === "sidebar" ? "bg-drawer-border/40" : "bg-grouped-card",
        props.selected && "border-2 border-primary",
      )}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      {statusValue ? (
        <View className="absolute right-4 top-4">
          <ThreadRowStatus
            environmentId={thread.environmentId}
            selected={false}
            value={statusValue}
          />
        </View>
      ) : null}
      <AgentIcon heading={heading} project={props.project} size="tile" />
      <Text
        className="self-stretch text-center text-lg font-t3-medium text-foreground"
        numberOfLines={1}
      >
        {heading}
      </Text>
    </Pressable>
  );
  return (
    <View className="flex-1">
      {menuActions.length === 0 ? (
        tile
      ) : (
        <Menu
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          actions={menuActions}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "unpin") props.onUnpinThread(thread);
            if (nativeEvent.event === "voice-mode") {
              requestVoiceMode(scopedThreadKey(thread.environmentId, thread.id));
              props.onSelectThread(thread);
            }
          }}
          shouldOpenOnLongPress
        >
          {tile}
        </Menu>
      )}
    </View>
  );
}
