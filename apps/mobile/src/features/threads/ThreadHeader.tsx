import { useGT, useMessages } from "gt-react-native";
import { Platform } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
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
import { ThreadAgentTabs, useAgentTabs } from "./ThreadAgentTabs";

type ThreadHeaderProps = {
  readonly title: string;
  readonly subtitle: string;
  /** The open thread, keyed like `scopedThreadKey`; a draft has none. */
  readonly threadKey?: string;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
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

/**
 * Fork: an agent's thread shows the agents as tabs in place of its title. Every thread has no git
 * controls and keeps files and terminal behind one options menu. Back stays the native one: any
 * custom Back hides it, and UIKit then turns off the edge swipe.
 */
function PhoneThreadHeader(props: ThreadHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const agentTabs = useAgentTabs();
  const agentKey = agentTabs.some((tab) => tab.key === props.threadKey) ? props.threadKey : null;
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const items = [
    ...(props.hasThreadCwd
      ? [
          {
            id: "files",
            title: gt("Files"),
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
  return (
    <AppBar
      title={props.title}
      subtitle={agentKey ? null : props.subtitle}
      titleContent={agentKey ? <ThreadAgentTabs selectedThreadKey={agentKey} /> : undefined}
      onBackToList={goBack}
      menus={items.length ? [{ title: gt("More actions"), icon: "ellipsis", items }] : []}
      hideBottomBorder
    />
  );
}

function ThreadToolbarHeader(props: ThreadHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = props.hasThreadCwd
    ? [
        {
          accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
          icon: "folder",
          selected: filesVisible,
          disabled: !props.gitControls.canOpenFiles,
          separateBackground: false,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        },
      ]
    : [];
  const menus = [gitMenu, terminalMenu].filter((menu): menu is AppBarMenu => menu !== null);

  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      onBackToList={goBack}
      onCompose={props.draft ? undefined : startNewTask}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt("Return to chat"),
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
