import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { use } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { useProjects } from "../../state/entities";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { HeaderItemsWidthContext } from "../../native/header-items-width";
import { cn } from "../../lib/cn";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { AgentIcon } from "./AgentIcon";
import {
  resolveThreadListV2AgentThreads,
  resolveThreadListV2CardHeading,
  resolveThreadListV2RowStatus,
  threadHasUnseenCompletion,
  type ThreadListV2Status,
} from "./threadListV2";

/** Fork: what an agent's nav seat says about it: its row's status, or "done" for an unread finish. */
export type AgentTabStatus = Exclude<ThreadListV2Status, "ready"> | "done";

type AgentTabRow = readonly [
  environmentId: string,
  threadId: string,
  projectId: string,
  title: string,
  status: AgentTabStatus | null,
  goalActive: boolean,
];

// A string compares by value, so a thread's streaming leaves the tabs alone; only an agent's
// pin, unpin, rename or change of status changes it.
const agentTabRowsAtom = Atom.make((get) =>
  JSON.stringify(
    resolveThreadListV2AgentThreads(get(steadyNavigationThreadShellsAtom)).map(
      (thread): AgentTabRow => {
        const status = resolveThreadListV2RowStatus(thread);
        return [
          thread.environmentId,
          thread.id,
          thread.projectId,
          thread.title,
          status !== "ready" ? status : threadHasUnseenCompletion(thread) ? "done" : null,
          thread.goal?.status === "active",
        ];
      },
    ),
  ),
).pipe(Atom.withLabel("mobile-agent-tab-rows"));

const agentTabsAtom = Atom.make((get) =>
  (JSON.parse(get(agentTabRowsAtom)) as AgentTabRow[]).map(
    ([environmentId, threadId, projectId, title, status, goalActive]) => ({
      key: scopedThreadKey(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
      environmentId: EnvironmentId.make(environmentId),
      threadId: ThreadId.make(threadId),
      projectId: ProjectId.make(projectId),
      title,
      status,
      goalActive,
    }),
  ),
).pipe(Atom.withLabel("mobile-agent-tabs"));

export type AgentTab = Atom.Type<typeof agentTabsAtom>[number];

/** Fork: the agents the home shows as tiles, which a phone's thread bar or bottom nav shows. */
export function useAgentTabs() {
  return useAtomValue(agentTabsAtom);
}

/** Fork: an agent's project and the name its tile, tab and nav seat show. */
export function useAgentTabHeading() {
  const projects = useProjects();
  return (tab: AgentTab) => {
    const project =
      projects.find(
        (candidate) =>
          scopedProjectKey(candidate.environmentId, candidate.id) ===
          scopedProjectKey(tab.environmentId, tab.projectId),
      ) ?? null;
    return { project, heading: resolveThreadListV2CardHeading(tab.title, project).heading };
  };
}

const TAB_WIDTH = 52;
const MIN_TAB_WIDTH = 38;
// The bar's full height, Apple's smallest touch target. The highlight drawn inside stays shorter.
const TAB_TOUCH_HEIGHT = 44;
// UIKit keeps this gap between a custom title and the bar's buttons on each side.
const TITLE_GAP = 12;

/**
 * Fork: a phone's thread bar as tabs of the agents, each its tile's icon. Tapping one shows that
 * agent's thread in place of this one.
 */
export function ThreadAgentTabs(props: { readonly selectedThreadKey: string }) {
  const tabs = useAgentTabs();
  const agentHeading = useAgentTabHeading();
  const selectDetail = useSelectWorkspaceDetail();
  const { width } = useWindowDimensions();
  // The bar's title space, so the tabs sit centred between Back and the options button.
  const titleWidth = Math.max(
    TAB_WIDTH,
    width - (use(HeaderItemsWidthContext) ?? 160) - 2 * TITLE_GAP,
  );
  // Tabs narrow to fit every agent; past that they scroll, with the open one starting in view.
  const tabWidth = Math.max(MIN_TAB_WIDTH, Math.min(TAB_WIDTH, titleWidth / tabs.length));
  const selectedIndex = tabs.findIndex((tab) => tab.key === props.selectedThreadKey);
  const startOffset = Math.min(
    Math.max(0, tabs.length * tabWidth - titleWidth),
    Math.max(0, selectedIndex * tabWidth - (titleWidth - tabWidth) / 2),
  );
  return (
    <View accessibilityRole="tablist" style={{ width: titleWidth }}>
      <ScrollView
        horizontal
        contentOffset={{ x: startOffset, y: 0 }}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center" }}
      >
        {tabs.map((tab) => {
          const { project, heading } = agentHeading(tab);
          const selected = tab.key === props.selectedThreadKey;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityLabel={heading}
              accessibilityState={{ selected }}
              onPress={
                selected
                  ? undefined
                  : () =>
                      selectDetail({
                        name: "Thread",
                        params: { environmentId: tab.environmentId, threadId: tab.threadId },
                      })
              }
              className="justify-center"
              style={({ pressed }) => ({
                width: tabWidth,
                height: TAB_TOUCH_HEIGHT,
                opacity: pressed ? 0.5 : 1,
              })}
            >
              <View
                className={cn(
                  "h-10 items-center justify-center rounded-2xl",
                  selected && "bg-foreground/10",
                )}
              >
                <AgentIcon heading={heading} project={project} size="tab" />
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
