import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import {
  projectAutoMonogram,
  projectIconColorClassNames,
  resolveProjectIconGlyph,
} from "../../lib/projectIcon";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { ThreadRowStatus, threadRowStatusLabel } from "./thread-list-v2-items";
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
              project={props.projectOf(agent.item.thread)}
              pinningSupported={props.pinningSupported(agent.item.thread)}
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
  return `${agent.item.thread.environmentId}:${agent.item.thread.id}`;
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
  const { thread, wokeAt } = props.agent.item;
  const heading = resolveThreadListV2CardHeading(thread.title, props.project).heading;
  const glyph = props.project
    ? (resolveProjectIconGlyph(props.project.projectIcon, props.project.title) ??
      projectAutoMonogram(props.project.title))
    : null;
  const colors = projectIconColorClassNames(glyph?.kind === "monogram" ? glyph.color : "gray");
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
  const timeLabel = props.agent.timeLabel && m(props.agent.timeLabel);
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
      timeLabel,
      snoozeWakeLabel: undefined,
      providerNameLabel: null,
      hasQueuedMessages: false,
      regeneratingTitle: false,
    },
    m,
  );
  const menuActions: MenuAction[] = props.pinningSupported
    ? [{ id: "unpin", title: gt("Unpin", { $context: "verb, thread action" }), image: "pin.slash" }]
    : [];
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
        "aspect-square justify-between rounded-3xl p-4",
        props.pane === "sidebar" ? "bg-drawer-border/40" : "bg-grouped-card",
        props.selected && "border-2 border-primary",
      )}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <View className={cn("h-14 w-14 items-center justify-center rounded-2xl", colors.background)}>
        <Text className={cn("text-3xl font-t3-bold", colors.text)}>
          {Array.from(heading.trim())[0]?.toLocaleUpperCase() ?? "?"}
        </Text>
      </View>
      <View className="gap-1">
        <Text className="text-lg font-t3-medium text-foreground" numberOfLines={1}>
          {heading}
        </Text>
        <View className="min-h-4 flex-row">
          {woke ? (
            <ThreadRowStatus
              environmentId={thread.environmentId}
              selected={false}
              value={{ kind: "woke", onDismiss: dismissWoke }}
            />
          ) : statusEntry ? (
            <ThreadRowStatus
              environmentId={thread.environmentId}
              selected={false}
              value={{
                kind: "run",
                label: statusEntry,
                timerStartedAt:
                  status === "working"
                    ? resolveThreadWorkingStartedAt(thread)
                    : status === "waiting"
                      ? (thread.latestRun?.completedAt ?? null)
                      : null,
              }}
            />
          ) : (
            <Text className="text-xs text-foreground-tertiary">{timeLabel}</Text>
          )}
        </View>
      </View>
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
          }}
          shouldOpenOnLongPress
        >
          {tile}
        </Menu>
      )}
    </View>
  );
}
