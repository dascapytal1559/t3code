import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useComposerMenuState } from "../chat/useComposerMenuState";
import { m as resolveMessage } from "../../i18n/messages";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { NEW_SESSION_COLD_MIN_TOKENS } from "@t3tools/shared/agentContextPolicy";
import { useEnvironmentsWithScope } from "../../state/session";
import { mapAtomCommandResult, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import {
  type EnvironmentId,
  type ProjectClearAfterQuiet,
  type ProjectIdleCompaction,
  type SidebarProjectGroupingMode,
} from "@t3tools/contracts";
import {
  checkProjectAccess,
  reportProjectFailure,
  useProjectGroupUpdate,
  type ProjectGroupUpdate,
} from "../../hooks/useProjectGroupUpdate";
import { Navigate, useLocation, useNavigate } from "@tanstack/react-router";
import { InfoIcon, Trash2Icon } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { T, useGT, useMessages, plural, part } from "gt-react";

import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { releaseProjectDraftUploads } from "../../lib/composerDraftUploads";
import { persistClientSettingsUpdate, useClientSettings } from "../../hooks/useSettings";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { readLocalApi } from "../../localApi";
import {
  derivePhysicalProjectKey,
  SCRATCH_PROJECT_TITLE,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  PROJECT_GROUPING_MODE_LABELS,
  withProjectGroupingOverride,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useThreadShells, waitForProjectRemoval } from "../../state/entities";
import { refreshProjectFaviconUrl } from "../../state/assets";
import { projectEnvironment } from "../../state/projects";
import { ProjectFavicon } from "../ProjectFavicon";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import {
  canPickExternalProjectFavicon,
  ProjectFaviconPickerDialog,
} from "./ProjectFaviconPickerDialog";
import { ProjectActionsSettings } from "./ProjectActionsSettings";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { ProjectRepositoriesSettings } from "./ProjectRepositoriesSettings";
import { ProjectWorktreeLayoutSettings } from "./ProjectWorktreeLayoutSettings";
import {
  defaultProjectIcon,
  hasDefaultProjectIcon,
  isProjectIdleCompaction,
  isQuietClearMode,
  parseQuietMinutes,
  PROJECT_IDLE_COMPACTION_CHOICES,
  PROJECT_IDLE_COMPACTION_LABELS,
  projectGroupTitleNeedsUpdate,
  QUIET_CLEAR_MODE_LABELS,
  QUIET_CLEAR_MODES,
  type QuietClearMode,
  scopeProjectSettingsGroup,
} from "./ProjectSettingsPanel.logic";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";
import { readUnloadedThreadCount } from "../../state/olderSettledShelf";
import { settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TooltipPath } from "../ui/tooltip";
import { useFormattingLocale } from "~/i18n/I18nProvider";

const ProjectIconPickerDialog = lazy(() =>
  import("./ProjectIconPickerDialog").then((module) => ({
    default: module.ProjectIconPickerDialog,
  })),
);

function isGroupingSelection(value: unknown): value is SidebarProjectGroupingMode | "inherit" {
  return (
    value === "inherit" ||
    value === "repository" ||
    value === "repository_path" ||
    value === "separate"
  );
}

// Grouping overrides are client settings, so they stay editable without project write access.
function CheckoutGroupingSelect({ member }: { member: SidebarProjectGroupMember }) {
  const gt = useGT();
  const m = useMessages();
  const overrideKey = derivePhysicalProjectKey(member);
  const globalMode = useClientSettings((settings) => settings.sidebarProjectGroupingMode);
  const selection = useClientSettings(
    (settings) => settings.sidebarProjectGroupingOverrides?.[overrideKey] ?? "inherit",
  );
  return (
    <Select
      value={selection}
      onValueChange={(value) => {
        if (!isGroupingSelection(value)) return;
        persistClientSettingsUpdate((current) => ({
          ...current,
          sidebarProjectGroupingOverrides: withProjectGroupingOverride(
            current.sidebarProjectGroupingOverrides,
            overrideKey,
            value,
          ),
        })).catch((error) => {
          console.error("Failed to save checkout grouping rule", error);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not save grouping rule`,
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
                  : gt`An error occurred.`,
            }),
          );
        });
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={gt`Grouping rule for ${{ path: member.workspaceRoot }} on ${{
          environment: member.environmentLabel
            ? `${member.environmentLabel} (${member.environmentId})`
            : member.environmentId,
        }}`}
      >
        <SelectValue>
          {selection === "inherit"
            ? gt`Default (${{ mode: m(PROJECT_GROUPING_MODE_LABELS[globalMode]) }})`
            : m(PROJECT_GROUPING_MODE_LABELS[selection])}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem hideIndicator value="inherit">
          <T>Use global default</T>
        </SelectItem>
        <SelectItem hideIndicator value="repository">
          {m(PROJECT_GROUPING_MODE_LABELS.repository)}
        </SelectItem>
        <SelectItem hideIndicator value="repository_path">
          {m(PROJECT_GROUPING_MODE_LABELS.repository_path)}
        </SelectItem>
        <SelectItem hideIndicator value="separate">
          {m(PROJECT_GROUPING_MODE_LABELS.separate)}
        </SelectItem>
      </SelectPopup>
    </Select>
  );
}

export type ProjectSettingsCategory = "general" | "source-control" | "project";

interface ProjectSelection {
  readonly key: string;
  readonly environmentId: EnvironmentId | null;
  readonly checkoutKey: string | null;
  readonly memberKeys: ReadonlyArray<string>;
}

function sameProjectSelection(a: ProjectSelection | null, b: ProjectSelection): boolean {
  return (
    a !== null &&
    a.key === b.key &&
    a.environmentId === b.environmentId &&
    a.checkoutKey === b.checkoutKey &&
    a.memberKeys.length === b.memberKeys.length &&
    a.memberKeys.every((key, index) => key === b.memberKeys[index])
  );
}

export function ProjectSettingsPanel({
  projectKey,
  environmentId = null,
  checkoutKey = null,
  unavailable,
}: {
  projectKey: string;
  environmentId?: EnvironmentId | null;
  checkoutKey?: string | null;
  unavailable?: ReactNode;
}) {
  const gt = useGT();
  const groups = useSettingsProjectGroups();
  const pathname = useLocation({ select: (location) => location.pathname });

  const selected = groups.find((group) => group.projectKey === projectKey) ?? null;
  const members =
    selected?.memberProjects.filter(
      (member) =>
        (environmentId === null || member.environmentId === environmentId) &&
        (checkoutKey === null || member.physicalProjectKey === checkoutKey),
    ) ?? [];

  // Retain group members so grouping-rule changes can follow the project to its new group.
  const [lastSelection, setLastSelection] = useState<ProjectSelection | null>(null);
  if (selected && members.length > 0) {
    const current: ProjectSelection = {
      key: selected.projectKey,
      environmentId,
      checkoutKey,
      memberKeys: members.map((member) => member.physicalProjectKey),
    };
    if (!sameProjectSelection(lastSelection, current)) setLastSelection(current);
  }

  const successor =
    members.length === 0 &&
    lastSelection?.key === projectKey &&
    lastSelection.environmentId === environmentId &&
    lastSelection.checkoutKey === checkoutKey
      ? groups.find((group) =>
          group.memberProjects.some((member) =>
            lastSelection.memberKeys.includes(member.physicalProjectKey),
          ),
        )
      : undefined;
  if (successor) {
    return (
      <Navigate
        to={pathname}
        search={{
          project: successor.projectKey,
          machine: environmentId ?? undefined,
          checkout: checkoutKey ?? undefined,
        }}
        replace
        hashScrollIntoView={false}
      />
    );
  }

  if ((!selected || members.length === 0) && unavailable != null) return unavailable;

  if (!selected) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
        {groups.length === 0
          ? gt`Add a project from the sidebar to configure it here.`
          : gt`This project is no longer available.`}
      </div>
    );
  }
  if (members.length === 0)
    return (
      <p className="p-8 text-sm text-muted-foreground">
        <T>This checkout is no longer available in the selected project and environment.</T>
      </p>
    );
  const scopedGroup = scopeProjectSettingsGroup(selected, members);
  return (
    <ProjectDetail
      key={`${selected.projectKey}:${environmentId ?? "all"}:${checkoutKey ?? "all"}`}
      group={scopedGroup}
      allMembers={selected.memberProjects}
      hasOtherMembers={members.length < selected.memberProjects.length}
    />
  );
}

function ProjectDetail({
  group,
  allMembers,
  hasOtherMembers,
}: {
  group: SidebarProjectSnapshot;
  /** Pin and archive belong to the whole project, even when one machine is picked. */
  allMembers: ReadonlyArray<SidebarProjectGroupMember>;
  hasOtherMembers: boolean;
}) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const messages = useMessages();
  const navigate = useNavigate({ from: "/settings" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const editableIds = useEnvironmentsWithScope(allMembers, AuthOrchestrationOperateScope);
  const canEditGroup = group.memberProjects.every((member) =>
    editableIds.has(member.environmentId),
  );
  const filePickerProject =
    group.memberProjects.find(
      (member) => environmentById.get(member.environmentId)?.serverConfig != null,
    ) ?? group.memberProjects[0]!;
  const threads = useThreadShells();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const projectNameEditedRef = useRef(false);

  const faviconPath = group.faviconPath ?? null;
  const projectIcon = group.projectIcon ?? null;
  const pickProjectFavicon =
    typeof window !== "undefined" &&
    group.memberProjects.every(
      (member) =>
        member.environmentId === primaryEnvironmentId &&
        canPickExternalProjectFavicon(member.workspaceRoot, navigator.platform),
    )
      ? window.desktopBridge?.pickProjectFavicon
      : undefined;

  const { updateProjectGroup, canOrganizeProjectGroup } = useProjectGroupUpdate();
  const updateAllMembers = (
    input: ProjectGroupUpdate | ((member: SidebarProjectGroupMember) => ProjectGroupUpdate),
    failureTitle: string,
  ) => updateProjectGroup(group.memberProjects, input, failureTitle);
  const canOrganize =
    allMembers.every((member) => editableIds.has(member.environmentId)) &&
    canOrganizeProjectGroup(allMembers);
  const [isOrganizing, setIsOrganizing] = useState(false);
  const organize = async (input: ProjectGroupUpdate, failureTitle: string) => {
    setIsOrganizing(true);
    await updateProjectGroup(allMembers, input, failureTitle);
    setIsOrganizing(false);
  };

  const renameGroup = async (input: HTMLInputElement, wasEdited: boolean) => {
    const title = input.value.trim();
    if (!title) {
      input.value = group.displayName;
      toastManager.add({ type: "warning", title: gt`Project title cannot be empty` });
      return;
    }
    if (!projectGroupTitleNeedsUpdate(group.memberProjects, title, wasEdited)) return;
    await updateAllMembers({ title }, gt`Failed to rename project`);
  };

  const agentName = filePickerProject.agentName ?? null;
  const saveAgentName = (value: string) => {
    const next = value.trim() || null;
    if (next === agentName) return;
    void updateAllMembers({ agentName: next }, gt`Failed to save agent name`);
  };

  const clearAfterQuiet = filePickerProject.clearAfterQuiet ?? null;
  // Picking "after a set time" waits for the minutes before it saves anything. The pick lasts
  // until the stored setting changes, by its save or from elsewhere.
  const [quietPickFrom, setQuietPickFrom] = useState<ProjectClearAfterQuiet | null>();
  if (quietPickFrom !== undefined && quietPickFrom !== clearAfterQuiet) {
    setQuietPickFrom(undefined);
  }
  const pickingQuietMinutes = quietPickFrom !== undefined;
  const quietMode: QuietClearMode =
    pickingQuietMinutes || typeof clearAfterQuiet === "number"
      ? "minutes"
      : clearAfterQuiet === "cache"
        ? "cache"
        : "off";
  const quietMinutesShown = typeof clearAfterQuiet === "number" ? String(clearAfterQuiet) : "";
  const saveClearAfterQuiet = (next: ProjectClearAfterQuiet | null) => {
    if (typeof next !== "number") setQuietPickFrom(undefined);
    if (next === clearAfterQuiet) return;
    void updateAllMembers(
      { clearAfterQuiet: next },
      gt`Failed to save the fresh-session-after-quiet setting`,
    );
  };
  const chooseQuietMode = (mode: QuietClearMode) => {
    if (mode === "minutes") {
      if (typeof clearAfterQuiet !== "number") setQuietPickFrom(clearAfterQuiet);
      return;
    }
    saveClearAfterQuiet(mode === "cache" ? "cache" : null);
  };
  const typeQuietMinutes = (input: HTMLInputElement) => {
    const minutes = parseQuietMinutes(input.value);
    if (minutes === undefined) {
      input.value = quietMinutesShown;
      return;
    }
    if (minutes === null && typeof clearAfterQuiet !== "number") {
      setQuietPickFrom(undefined);
      return;
    }
    saveClearAfterQuiet(minutes);
  };
  const idleCompaction = filePickerProject.idleCompaction ?? "default";
  const saveIdleCompaction = (next: ProjectIdleCompaction) => {
    if (next === idleCompaction) return;
    void updateAllMembers(
      { idleCompaction: next },
      gt`Failed to save the compact idle threads setting`,
    );
  };
  const leanClaudeStartup = filePickerProject.leanClaudeStartup === true;
  const clearBeforeAutoCompact = filePickerProject.clearBeforeAutoCompact === true;
  const clearOnModelChange = filePickerProject.clearOnModelChange === true;
  const leanT3Instructions = filePickerProject.leanT3Instructions === true;

  const [faviconPickerOpen, setFaviconPickerOpen] = useComposerMenuState(!canEditGroup);
  const [iconPickerOpen, setIconPickerOpen] = useComposerMenuState(!canEditGroup);
  const [isSavingFavicon, setIsSavingFavicon] = useState(false);
  const savingFaviconRef = useRef(false);
  const setProjectIcon = async (input: Parameters<typeof updateAllMembers>[0]) => {
    if (savingFaviconRef.current) return;
    savingFaviconRef.current = true;
    setIsSavingFavicon(true);
    await updateAllMembers(input, gt`Failed to update project icon`);
    for (const member of group.memberProjects) {
      const update = typeof input === "function" ? input(member) : input;
      if (update.faviconPath === undefined || update.projectIcon) continue;
      refreshProjectFaviconUrl({
        environmentId: member.environmentId,
        cwd: member.workspaceRoot,
        faviconPath: update.faviconPath,
      });
    }
    savingFaviconRef.current = false;
    setIsSavingFavicon(false);
  };

  const hasMultipleCheckouts = group.memberProjects.length > 1;
  const canResetScratchTitle =
    group.memberProjects.every((member) => member.isScratch) &&
    group.memberProjects.some((member) => member.title !== SCRATCH_PROJECT_TITLE);

  const removeMembers = async (members: ReadonlyArray<SidebarProjectGroupMember>) => {
    if (checkProjectAccess(members, gt`Failed to remove project`)) return;
    const api = readLocalApi();
    if (!api) return;

    const { projectThreads, isWholeGroup, confirmationMessage } = planProjectRemoval(
      {
        members,
        groupMemberCount: group.memberProjects.length,
        hasOtherMembers,
        displayName: group.displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
      },
      resolveMessage,
    );
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    if (checkProjectAccess(members, gt`Failed to remove project`)) return;

    const draftStore = useComposerDraftStore.getState();
    const remainingMember = allMembers.find(
      (candidate) =>
        !members.some(
          (member) =>
            member.environmentId === candidate.environmentId && member.id === candidate.id,
        ),
    );
    for (const member of members) {
      if (checkProjectAccess([member], gt`Failed to remove project`)) return;
      const memberThreads = projectThreads.filter(
        (thread) => thread.environmentId === member.environmentId && thread.projectId === member.id,
      );
      const result = mapAtomCommandResult(
        await deleteProject({
          environmentId: member.environmentId,
          input: {
            projectId: member.id,
            force: true,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        reportProjectFailure(gt`Failed to remove "${{ title: member.title }}"`, result);
        return;
      }
      const projectRef = scopeProjectRef(member.environmentId, member.id);
      await waitForProjectRemoval(projectRef);
      releaseProjectDraftUploads(
        projectRef,
        memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
      );
      // A checkout holds its ordinary draft plus one draft per thread group; move them all.
      if (remainingMember) {
        const drafts = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey);
        for (const [draftId, draft] of drafts) {
          if (draft.environmentId !== member.environmentId || draft.projectId !== member.id) {
            continue;
          }
          if (draft.promotedTo) continue;
          draftStore.setDraftThreadContext(DraftId.make(draftId), {
            projectRef: scopeProjectRef(remainingMember.environmentId, remainingMember.id),
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
        }
      }
      draftStore.clearProjectDraftThreadId(projectRef);
    }

    if (isWholeGroup && !hasOtherMembers) {
      void navigate({
        to: "/settings/projects",
        search: ({ machine }) => ({ project: undefined, machine, checkout: undefined }),
        replace: true,
      });
    }
  };

  const checkoutsByEnvironment = new Map<EnvironmentId, SidebarProjectGroupMember[]>();
  for (const member of group.memberProjects) {
    const members = checkoutsByEnvironment.get(member.environmentId);
    if (members) members.push(member);
    else checkoutsByEnvironment.set(member.environmentId, [member]);
  }
  // A lone checkout is removed from the Danger section, but it still needs its grouping
  // rule here so "Keep separate" can be undone.
  const checkoutControls = (member: SidebarProjectGroupMember) => (
    <div className="flex w-full min-w-0 items-center gap-2 @min-[32rem]/settings-row:w-auto">
      <div className="min-w-0 flex-1 @min-[32rem]/settings-row:w-72 @min-[32rem]/settings-row:flex-none">
        <CheckoutGroupingSelect member={member} />
      </div>
      {hasMultipleCheckouts ? (
        <Button
          size="sm"
          variant="outline"
          disabled={!editableIds.has(member.environmentId)}
          onClick={() => void removeMembers([member])}
          aria-label={gt`Remove checkout ${{ path: member.workspaceRoot }}`}
        >
          {gt({ context: "verb, removes a checkout" })`Remove`}
        </Button>
      ) : null}
    </div>
  );
  const checkoutChoices = (
    <SettingsSection title={gt`Checkouts`}>
      <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
        <T>
          Grouping rule decides how each checkout joins project groups in the sidebar. Changing it
          can move a checkout to a different project.
        </T>
      </p>
      {Array.from(checkoutsByEnvironment, ([environmentId, members]) => {
        if (checkoutsByEnvironment.size === 1) {
          return members.map((member) => (
            <SettingsRow
              key={member.physicalProjectKey}
              title={member.environmentLabel ?? gt`Environment`}
              description={member.workspaceRoot}
              control={checkoutControls(member)}
            />
          ));
        }
        const firstMember = members[0]!;
        const hasMultiple = members.length > 1;
        const environment = environmentById.get(environmentId);
        const labels = environment
          ? settingsScopeEnvironmentLabels(environment, environments)
          : {
              primary: firstMember.environmentLabel ?? gt`Environment`,
              secondary: environmentId,
            };
        return (
          <SettingsRow
            key={environmentId}
            title={labels.primary}
            description={
              <>
                {labels.secondary ? (
                  <span className="block truncate">{labels.secondary}</span>
                ) : null}
                {!hasMultiple ? (
                  <SharedTooltipTrigger
                    render={<span className="block truncate" />}
                    label={<TooltipPath>{firstMember.workspaceRoot}</TooltipPath>}
                  >
                    {firstMember.workspaceRoot}
                  </SharedTooltipTrigger>
                ) : null}
              </>
            }
            control={hasMultiple ? undefined : checkoutControls(firstMember)}
          >
            {hasMultiple ? (
              <div className="space-y-3 pb-2 pt-1">
                {members.map((member) => (
                  <div
                    key={member.physicalProjectKey}
                    className="flex min-w-0 flex-col gap-1.5 @min-[36rem]/settings-row:flex-row @min-[36rem]/settings-row:items-center @min-[36rem]/settings-row:justify-between @min-[36rem]/settings-row:gap-3"
                  >
                    <SharedTooltipTrigger
                      render={
                        <span className="min-w-0 max-w-full truncate text-xs text-muted-foreground/80" />
                      }
                      label={<TooltipPath>{member.workspaceRoot}</TooltipPath>}
                    >
                      {member.workspaceRoot}
                    </SharedTooltipTrigger>
                    <div className="shrink-0">{checkoutControls(member)}</div>
                  </div>
                ))}
              </div>
            ) : null}
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );

  return (
    <>
      <SettingsPageContainer className="gap-6">
        <Alert variant="info">
          <InfoIcon aria-hidden />
          <AlertDescription>
            <T>
              Can't find a setting? Keep this project picked above and hop to any other settings
              page.
            </T>
          </AlertDescription>
        </Alert>
        <SettingsSection id="project-overview" title={gt`Project`} hideTitle>
          {!canEditGroup ? (
            <p className="px-3 py-2 text-sm text-muted-foreground sm:px-4">
              {group.memberProjects.length > 1
                ? gt`Shared settings require permission to change every checkout in this group.`
                : gt`This connection cannot change this project.`}
            </p>
          ) : null}
          <SettingsRow
            title={gt`Name`}
            description={gt`The shared name for this project group in the sidebar and thread lists.`}
            resetAction={
              canResetScratchTitle ? (
                <SettingResetButton
                  ariaLabel={gt`Reset project name to default`}
                  disabled={!canEditGroup}
                  onClick={() =>
                    void updateAllMembers(
                      { title: SCRATCH_PROJECT_TITLE },
                      gt`Failed to rename project`,
                    )
                  }
                />
              ) : null
            }
            control={
              <Input
                key={`${group.projectKey}:${group.displayName}`}
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`Project name`}
                disabled={!canEditGroup}
                defaultValue={group.displayName}
                onChange={() => {
                  projectNameEditedRef.current = true;
                }}
                onBlur={(event) => {
                  const wasEdited = projectNameEditedRef.current;
                  projectNameEditedRef.current = false;
                  void renameGroup(event.currentTarget, wasEdited);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            }
          />
          <SettingsRow
            title={gt`Agent name`}
            description={gt`For a standing agent: its thread cards show this name instead of the thread title and project.`}
            resetAction={
              agentName !== null ? (
                <SettingResetButton
                  ariaLabel={gt`Reset agent name to default`}
                  disabled={!canEditGroup}
                  onClick={() => saveAgentName("")}
                />
              ) : null
            }
            control={
              <Input
                key={`${group.projectKey}:agent:${agentName ?? ""}`}
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`Agent name`}
                placeholder={gt({ context: "no agent name set" })`None`}
                maxLength={64}
                disabled={!canEditGroup}
                defaultValue={agentName ?? ""}
                onBlur={(event) => saveAgentName(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            }
          />
          <SettingsRow
            title={gt`Fresh session after quiet`}
            description={gt`Once a thread here has been quiet this long, its next new message starts a fresh session; a pinned agent starts one there and then. A session under ${{ tokens: formatContextWindowTokens(NEW_SESSION_COLD_MIN_TOKENS, formattingLocale) }} keeps going. Only Claude reports cache expiry, so other providers clear only after a set time.`}
            resetAction={
              clearAfterQuiet !== null ? (
                <SettingResetButton
                  ariaLabel={gt`Reset fresh session after quiet to default`}
                  disabled={!canEditGroup}
                  onClick={() => saveClearAfterQuiet(null)}
                />
              ) : null
            }
            control={
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <Select
                  value={quietMode}
                  onValueChange={(value) => {
                    if (isQuietClearMode(value)) chooseQuietMode(value);
                  }}
                  disabled={!canEditGroup}
                >
                  <SelectTrigger
                    size="sm"
                    className="min-w-0 flex-1 sm:w-48 sm:flex-none"
                    aria-label={gt`Fresh session after quiet`}
                  >
                    <SelectValue>{messages(QUIET_CLEAR_MODE_LABELS[quietMode])}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {QUIET_CLEAR_MODES.map((mode) => (
                      <SelectItem hideIndicator key={mode} value={mode}>
                        {messages(QUIET_CLEAR_MODE_LABELS[mode])}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                {quietMode === "minutes" ? (
                  <Input
                    key={`${group.projectKey}:quiet-minutes:${quietMinutesShown}`}
                    size="sm"
                    className="w-24"
                    aria-label={gt`Quiet minutes before a fresh session`}
                    placeholder={gt`Minutes`}
                    inputMode="numeric"
                    autoFocus={pickingQuietMinutes}
                    disabled={!canEditGroup}
                    defaultValue={quietMinutesShown}
                    onBlur={(event) => typeQuietMinutes(event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                  />
                ) : null}
              </div>
            }
          />
          <SettingsRow
            title={gt`Compact idle threads`}
            description={gt`When this project's idle Claude threads compact. Before the cache expires keeps the session going instead of a fresh one. Use default follows the Claude provider, then Providers > Advanced, except FirstMate's main thread, which compacts before the cache expires.`}
            resetAction={
              idleCompaction !== "default" ? (
                <SettingResetButton
                  ariaLabel={gt`Reset compact idle threads to default`}
                  disabled={!canEditGroup}
                  onClick={() => saveIdleCompaction("default")}
                />
              ) : null
            }
            control={
              <Select
                value={idleCompaction}
                onValueChange={(value) => {
                  if (isProjectIdleCompaction(value)) saveIdleCompaction(value);
                }}
                disabled={!canEditGroup}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-64"
                  aria-label={gt`Compact idle threads`}
                >
                  <SelectValue>
                    {messages(PROJECT_IDLE_COMPACTION_LABELS[idleCompaction])}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {PROJECT_IDLE_COMPACTION_CHOICES.map((mode) => (
                    <SelectItem hideIndicator key={mode} value={mode}>
                      {messages(PROJECT_IDLE_COMPACTION_LABELS[mode])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={gt`New session before auto-compact`}
            description={gt`This project's pinned agents start a new session at the end of a turn that leaves their context near Claude's auto-compact point, instead of letting Claude compact.`}
            control={
              <Switch
                checked={clearBeforeAutoCompact}
                disabled={!canEditGroup}
                onCheckedChange={(checked) =>
                  void updateAllMembers(
                    { clearBeforeAutoCompact: Boolean(checked) },
                    gt`Failed to save new session before auto-compact`,
                  )
                }
                aria-label={gt`New session before auto-compact`}
              />
            }
          />
          <SettingsRow
            title={gt`New session when the model changes`}
            description={gt`This project's pinned agents start a new session with the first message after you pick another model or account, instead of handing the conversation over.`}
            control={
              <Switch
                checked={clearOnModelChange}
                disabled={!canEditGroup}
                onCheckedChange={(checked) =>
                  void updateAllMembers(
                    { clearOnModelChange: Boolean(checked) },
                    gt`Failed to save new session when the model changes`,
                  )
                }
                aria-label={gt`New session when the model changes`}
              />
            }
          />
          <SettingsRow
            title={gt`Lean Claude startup`}
            description={gt`Claude threads here start with only this folder's .mcp.json servers and T3's own, and no skills list, so a fresh session costs less.`}
            control={
              <Switch
                checked={leanClaudeStartup}
                disabled={!canEditGroup}
                onCheckedChange={(checked) =>
                  void updateAllMembers(
                    { leanClaudeStartup: Boolean(checked) },
                    gt`Failed to save lean Claude startup`,
                  )
                }
                aria-label={gt`Lean Claude startup`}
              />
            }
          />
          <SettingsRow
            title={gt`Lean T3 instructions`}
            description={gt`This project's coordinator thread gets T3's instructions without the folder list, device, delegation and pull-request guidance, for a thread that never edits code itself.`}
            control={
              <Switch
                checked={leanT3Instructions}
                disabled={!canEditGroup}
                onCheckedChange={(checked) =>
                  void updateAllMembers(
                    { leanT3Instructions: Boolean(checked) },
                    gt`Failed to save lean T3 instructions`,
                  )
                }
                aria-label={gt`Lean T3 instructions`}
              />
            }
          />
          <SettingsRow
            title={gt`Project icon`}
            description={
              projectIcon?.kind === "lucide"
                ? `${projectIcon.name} · ${projectIcon.color}`
                : projectIcon?.kind === "monogram"
                  ? `${projectIcon.text} · ${projectIcon.color}`
                  : projectIcon?.kind === "emoji"
                    ? projectIcon.emoji
                    : (faviconPath ?? gt`Automatic`)
            }
            resetAction={
              group.memberProjects.some((member) => !hasDefaultProjectIcon(member)) ? (
                <SettingResetButton
                  ariaLabel={gt`Reset project icon to default`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => void setProjectIcon(defaultProjectIcon)}
                />
              ) : null
            }
            control={
              <div className="flex items-center gap-2">
                <ProjectFavicon project={group} className="size-6" />
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  aria-label={gt`Choose a project icon`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => setIconPickerOpen(true)}
                >
                  <T>Choose icon</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  aria-label={gt`Choose a project icon file`}
                  disabled={isSavingFavicon || !canEditGroup}
                  onClick={() => setFaviconPickerOpen(true)}
                >
                  <T>Choose file</T>
                </Button>
              </div>
            }
          />
          {canOrganize ? (
            <>
              <SettingsRow
                title={gt`Pin`}
                description={gt`Pinned projects come first in project pickers.`}
                control={
                  <Switch
                    checked={group.pinned}
                    disabled={isOrganizing}
                    onCheckedChange={(checked) =>
                      void organize(
                        { pinned: Boolean(checked) },
                        checked ? gt`Failed to pin project` : gt`Failed to unpin project`,
                      )
                    }
                    aria-label={gt`Pin project`}
                  />
                }
              />
              <SettingsRow
                title={gt`Archive`}
                description={
                  group.archived
                    ? gt`Hidden from project pickers. Threads and files are kept.`
                    : gt`Hides the project from project pickers. Threads and files are kept.`
                }
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isOrganizing}
                    onClick={() =>
                      void organize(
                        { archived: !group.archived },
                        group.archived
                          ? gt`Failed to unarchive project`
                          : gt`Failed to archive project`,
                      )
                    }
                  >
                    {group.archived
                      ? gt`Unarchive`
                      : gt({ context: "verb, archives a project" })`Archive`}
                  </Button>
                }
              />
            </>
          ) : null}
        </SettingsSection>
        <ProjectDefaultsSettings category="project" />
        <ProjectActionsSettings />
        <ProjectRepositoriesSettings members={group.memberProjects} />
        <ProjectWorktreeLayoutSettings members={group.memberProjects} />
        {checkoutChoices}
        <SettingsSection title={gt`Danger`}>
          <SettingsRow
            title={
              hasOtherMembers
                ? gt`Remove checkout`
                : group.memberProjects.length > 1
                  ? gt`Remove this project everywhere`
                  : gt`Remove project`
            }
            description={
              hasOtherMembers
                ? gt`Deletes the selected machine's checkout entries and their threads. Other machines and files on disk are not touched.`
                : group.memberProjects.length > 1
                  ? gt`${plural(
                      { count: group.memberProjects.length },
                      {
                        other: part`Deletes all ${{ count: group.memberProjects.length }} checkout entries and their threads on every machine. Files on disk are not touched.`,
                      },
                    )}`
                  : gt`Deletes the project entry and its threads. Files on disk are not touched.`
            }
            control={
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={!canEditGroup}
                onClick={() => void removeMembers(group.memberProjects)}
              >
                <Trash2Icon />
                {hasOtherMembers
                  ? gt`Remove checkout`
                  : group.memberProjects.length > 1
                    ? gt`Remove all entries`
                    : gt`Remove project`}
              </Button>
            }
          />
        </SettingsSection>
      </SettingsPageContainer>

      <ProjectFaviconPickerDialog
        key={`${filePickerProject.environmentId}:${filePickerProject.workspaceRoot}:${faviconPickerOpen}`}
        cwd={filePickerProject.workspaceRoot}
        environmentId={filePickerProject.environmentId}
        onOpenChange={setFaviconPickerOpen}
        {...(pickProjectFavicon
          ? { onPickExternal: () => pickProjectFavicon(filePickerProject.workspaceRoot) }
          : {})}
        onSelect={(path) => void setProjectIcon({ faviconPath: path, projectIcon: null })}
        open={faviconPickerOpen && canEditGroup}
        projectName={group.displayName}
      />
      {iconPickerOpen && canEditGroup ? (
        <Suspense fallback={null}>
          <ProjectIconPickerDialog
            current={projectIcon}
            projectName={group.title}
            open
            onOpenChange={setIconPickerOpen}
            onSelect={(icon) => void setProjectIcon({ faviconPath: null, projectIcon: icon })}
          />
        </Suspense>
      ) : null}
    </>
  );
}
