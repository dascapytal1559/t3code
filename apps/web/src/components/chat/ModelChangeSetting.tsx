import { AuthOrchestrationOperateScope, isPinnedAgentThread } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useId } from "react";

import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentsWithScope } from "../../state/session";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";

/**
 * Fork: what a model change does to a pinned agent's conversation, shown in its model picker and
 * kept with its project's other context settings, on every checkout as Settings saves it.
 */
export function ModelChangeSetting({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const labelId = useId();
  const { environmentId } = threadRef;
  const thread = useQuietThreadShell(threadRef);
  const project = useProject(
    thread === null ? null : { environmentId, projectId: thread.projectId },
  );
  const members =
    useSettingsProjectGroups().find((group) =>
      group.memberProjects.some(
        (member) => member.environmentId === environmentId && member.id === project?.id,
      ),
    )?.memberProjects ?? [];
  const editableIds = useEnvironmentsWithScope(members, AuthOrchestrationOperateScope);
  const { updateProjectGroup } = useProjectGroupUpdate();
  const applyThreadModelPick = useApplyThreadModelPick();
  if (thread === null || project === null || !isPinnedAgentThread(thread)) return null;
  const canEdit =
    members.length > 0 && members.every((member) => editableIds.has(member.environmentId));
  const startsFresh = project.clearOnModelChange === true;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/70 bg-muted/40 px-3 py-1.5">
      <span id={labelId} className="text-muted-foreground text-xs">
        <T>When you change model</T>
      </span>
      <ToggleGroup
        aria-labelledby={labelId}
        disabled={!canEdit}
        value={[startsFresh ? "fresh" : "keep"]}
        onValueChange={(next) => {
          const choice = next[0];
          if (choice === undefined || (choice === "fresh") === startsFresh) return;
          void updateProjectGroup(
            members,
            { clearOnModelChange: choice === "fresh" },
            gt`Failed to save what happens when you change model`,
          ).then((result) => {
            if (result._tag === "Success" && choice === "fresh") {
              void applyThreadModelPick(threadRef, true);
            }
          });
        }}
      >
        <Toggle value="keep">
          <T context="choice: a model change keeps the agent's conversation">
            Keep the conversation
          </T>
        </Toggle>
        <Toggle value="fresh">
          <T context="choice: a model change starts the agent's new session">Start fresh</T>
        </Toggle>
      </ToggleGroup>
    </div>
  );
}
