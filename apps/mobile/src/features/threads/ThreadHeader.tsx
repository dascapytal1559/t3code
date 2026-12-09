import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, EnvironmentId, type ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";
import { ThreadAgentTabs, useAgentTabHeading, useAgentTabs } from "./ThreadAgentTabs";
import { BottomNavSeats, usePhoneThreadMenuItems, useThreadPhoneAlert } from "../home/BottomNav";
import { phoneAlertMenuItem } from "../home/phone-thread-menu";
import { useNoHome } from "../home/use-phone-home";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { WorkersDropDown } from "./WorkersDropDown";
import { useIsCoordinatorThread, WorkersMiniMap } from "./WorkersMiniMap";
import { ThreadBarTitle } from "./ThreadBarTitle";

type ThreadHeaderProps = {
  readonly title: string;
  readonly subtitle: string;
  /** The open thread; a draft has none. */
  readonly threadRef?: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
  readonly subtitleAccent?: boolean;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly hasSubagents?: boolean;
  readonly onOpenAgentsInspector?: () => void;
};

export function ThreadHeader(props: ThreadHeaderProps) {
  const { layout } = useAdaptiveWorkspaceLayout();
  // Fork: the iPhone's thread bar; split view and Android keep upstream's.
  return Platform.OS === "ios" && !layout.usesSplitView ? (
    <PhoneThreadHeader {...props} />
  ) : (
    <ThreadToolbarHeader {...props} />
  );
}

type PhoneThreadActionsInput = Pick<
  ThreadHeaderProps,
  "gitControls" | "hasThreadCwd" | "onOpenFilesInspector" | "hasSubagents" | "onOpenAgentsInspector"
>;

/** Fork: what an iPhone thread offers beyond its reply box: its subagents, files and terminal. */
function phoneThreadActions(
  props: PhoneThreadActionsInput,
  gt: ReturnType<typeof useGT>,
  m: ReturnType<typeof useMessages>,
): AppBarMenuItem[] {
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  return [
    ...(props.hasSubagents && props.onOpenAgentsInspector
      ? [
          {
            id: "agents",
            title: gt`Agents`,
            icon: "person.2",
            onPress: props.onOpenAgentsInspector,
          },
        ]
      : []),
    ...(props.hasThreadCwd
      ? [
          {
            id: "files",
            title: gt`Files`,
            icon: "folder",
            disabled: !props.gitControls.canOpenFiles,
            onPress: props.onOpenFilesInspector,
          },
        ]
      : []),
    ...(terminalMenu
      ? [{ id: "terminal", title: terminalMenu.title, icon: "terminal", items: terminalMenu.items }]
      : []),
  ];
}

/** Fork: the seats under an iPhone thread without a home, in one slab with its reply box. */
export function ThreadBottomNav(props: { readonly threadKey: string }) {
  return <BottomNavSeats current={{ threadKey: props.threadKey }} />;
}

/**
 * Fork: an agent's thread shows the agents as tabs in place of its title. Every thread has no git
 * controls and keeps files and terminal behind one options menu. Back stays the native one: any
 * custom Back hides it, and UIKit then turns off the edge swipe. Without a home the bottom nav
 * carries the agents, and an agent's thread is a place with no Back.
 */
function PhoneThreadHeader(props: ThreadHeaderProps) {
  const noHome = useNoHome();
  return noHome ? <NoHomeThreadHeader {...props} /> : <HomeThreadHeader {...props} />;
}

/**
 * Fork: without a home, the options menu top right holds the thread's tools and the places the
 * nav has no seat for. An agent's bar leads with its name, so the name holds its place as you
 * switch agents; a coordinator's workers mini-map sits centred and drops the workers list down.
 */
function NoHomeThreadHeader(props: ThreadHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const threadKey = props.threadRef
    ? scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId)
    : undefined;
  const agentTab = useAgentTabs().find((tab) => tab.key === threadKey);
  const agentHeading = useAgentTabHeading();
  const coordinator = useIsCoordinatorThread(threadKey);
  const [workersOpen, setWorkersOpen] = useState(false);
  const { threadRef } = props;
  const miniMap = coordinator && threadRef !== undefined;
  const items = usePhoneThreadMenuItems(threadRef, phoneThreadActions(props, gt, m), {
    workers: !miniMap,
  });
  const heading = agentTab ? agentHeading(agentTab).heading : props.title;
  return (
    <>
      <AppBar
        title={heading}
        subtitle={agentTab || miniMap ? null : props.subtitle}
        subtitleAccent={props.subtitleAccent}
        titleContent={
          agentTab || miniMap ? (
            <ThreadBarTitle
              heading={heading}
              center={
                miniMap ? (
                  <WorkersMiniMap
                    environmentId={threadRef.environmentId}
                    threadId={threadRef.threadId}
                    onPress={() => setWorkersOpen(true)}
                  />
                ) : undefined
              }
            />
          ) : undefined
        }
        onBackToList={agentTab ? undefined : goBack}
        noBack={agentTab !== undefined}
        menus={items.length ? [{ title: gt`More actions`, icon: "ellipsis", items }] : []}
        hideBottomBorder
      />
      {workersOpen && threadRef ? (
        <WorkersDropDown
          environmentId={threadRef.environmentId}
          threadId={threadRef.threadId}
          onClosed={() => setWorkersOpen(false)}
        />
      ) : null}
    </>
  );
}

function HomeThreadHeader(props: ThreadHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const threadKey = props.threadRef
    ? scopedThreadKey(props.threadRef.environmentId, props.threadRef.threadId)
    : undefined;
  const agentTab = useAgentTabs().find((tab) => tab.key === threadKey);
  const agentKey = agentTab ? agentTab.key : null;
  const phoneAlert = useThreadPhoneAlert(props.threadRef);
  const items = [
    ...phoneThreadActions(props, gt, m),
    ...(phoneAlert ? [phoneAlertMenuItem(phoneAlert)] : []),
  ];
  return (
    <AppBar
      title={props.title}
      subtitle={agentKey ? null : props.subtitle}
      subtitleAccent={props.subtitleAccent}
      titleContent={agentKey ? <ThreadAgentTabs selectedThreadKey={agentKey} /> : undefined}
      onBackToList={goBack}
      noBack={false}
      menus={items.length ? [{ title: gt`More actions`, icon: "ellipsis", items }] : []}
      hideBottomBorder
    />
  );
}

function ThreadToolbarHeader(props: ThreadHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const agentsVisible = props.inspectorMode === "agents" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = [];
  if (props.hasSubagents && props.onOpenAgentsInspector) {
    actions.push({
      accessibilityLabel: gt`Agents`,
      icon: "person.2",
      selected: agentsVisible,
      separateBackground: false,
      onPress: agentsVisible ? toggleAuxiliaryPane : props.onOpenAgentsInspector,
    });
  }
  if (props.hasThreadCwd) {
    actions.push({
      accessibilityLabel: filesVisible ? gt`Close files` : gt`Open files`,
      icon: "folder",
      selected: filesVisible,
      disabled: !props.gitControls.canOpenFiles,
      separateBackground: false,
      onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
    });
  }
  if (props.cwd && serverConfig?.availableEditors.includes("devin")) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: serverConfig.environment.label,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, String(Cause.squash(result.cause)));
        }
      },
    });
  }
  const menus = [gitMenu, terminalMenu].filter((menu): menu is AppBarMenu => menu !== null);

  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      onBackToList={goBack}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt`Return to chat`,
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      hideBottomBorder
    />
  );
}
