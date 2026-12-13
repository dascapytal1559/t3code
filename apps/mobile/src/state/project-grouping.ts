import { useAtomValue } from "@effect/atom-react";
import { buildProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { useProjects } from "./entities";
import { mobilePreferencesAtom } from "./preferences";
import {
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  resolveMobileProjectGroupingSettings,
} from "./project-grouping.logic";

export * from "./project-grouping.logic";

export function useMobileProjectGroupingSettings() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferencesResult)
    ? resolveMobileProjectGroupingSettings(preferencesResult.value)
    : DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS;
}

/** Fork: the checkouts a project setting is saved to, grouped as Settings groups them. */
export function useProjectGroupMembers(
  ref: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId } | null,
): ReadonlyArray<EnvironmentProject> {
  const projects = useProjects();
  const { sidebarProjectGroupingMode } = useMobileProjectGroupingSettings();
  if (ref === null) return [];
  const group = buildProjectGroups({
    projects,
    settings: { sidebarProjectGroupingMode, sidebarProjectGroupingOverrides: {} },
  }).find((entry) =>
    entry.members.some(
      ({ project }) => project.environmentId === ref.environmentId && project.id === ref.projectId,
    ),
  );
  return group?.members.map(({ project }) => project) ?? [];
}
