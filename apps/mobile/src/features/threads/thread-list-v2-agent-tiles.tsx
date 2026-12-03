import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { AgentIcon } from "./AgentIcon";
import { HomeAgentPressable, homeAgentKey, useHomeAgent, type HomeAgentsProps } from "./home-agent";
import { ThreadRowStatus } from "./thread-list-v2-items";
import type { ThreadListV2Agent } from "./threadListV2";

/**
 * Fork: the home's whitelisted agents, two square tiles to a row. An agent is a pinned thread
 * that is not crew; unpinning it from its tile's menu returns it to the Workers section.
 */
export function ThreadListV2AgentTiles(
  props: HomeAgentsProps & { readonly pane: "screen" | "sidebar" },
) {
  const rows: ThreadListV2Agent[][] = [];
  for (let index = 0; index < props.agents.length; index += 2) {
    rows.push(props.agents.slice(index, index + 2));
  }
  return (
    <View className={cn("gap-3 pb-1 pt-2", props.pane === "sidebar" ? "px-3" : "px-screen-edge")}>
      {rows.map((row) => (
        <View key={row.map(homeAgentKey).join(" ")} className="flex-row gap-3">
          {row.map((agent) => (
            <AgentTile
              key={homeAgentKey(agent)}
              agent={agent}
              pane={props.pane}
              selected={homeAgentKey(agent) === props.selectedThreadKey}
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

function AgentTile(props: {
  readonly agent: ThreadListV2Agent;
  readonly pane: "screen" | "sidebar";
  readonly selected: boolean;
  readonly project: EnvironmentProject | null;
  readonly pinningSupported: boolean;
  readonly onSelectThread: HomeAgentsProps["onSelectThread"];
  readonly onUnpinThread: HomeAgentsProps["onUnpinThread"];
}) {
  const presentation = useHomeAgent(props.agent, props.project);
  return (
    <View className="flex-1">
      <HomeAgentPressable
        agent={props.agent}
        presentation={presentation}
        selected={props.selected}
        pinningSupported={props.pinningSupported}
        onSelectThread={props.onSelectThread}
        onUnpinThread={props.onUnpinThread}
        className={cn(
          "aspect-square items-center justify-center gap-3 rounded-3xl p-4",
          props.pane === "sidebar" ? "bg-drawer-border/40" : "bg-grouped-card",
          props.selected && "border-2 border-primary",
        )}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      >
        {presentation.statusValue ? (
          <View className="absolute right-4 top-4">
            <ThreadRowStatus
              environmentId={props.agent.thread.environmentId}
              selected={false}
              value={presentation.statusValue}
            />
          </View>
        ) : null}
        <AgentIcon heading={presentation.heading} project={props.project} size="tile" />
        {/* The name's line keeps room for descenders under its letters; leaving that room out of
            the centring puts the icon and the letters, not the line box, in the tile's middle. */}
        <Text
          className="-mb-1.5 self-stretch text-center text-lg font-t3-medium text-foreground"
          numberOfLines={1}
        >
          {presentation.heading}
        </Text>
      </HomeAgentPressable>
    </View>
  );
}
