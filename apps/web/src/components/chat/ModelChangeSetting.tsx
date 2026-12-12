import { AuthOrchestrationOperateScope, isPinnedAgentThread } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useId } from "react";

import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/**
 * Fork: what a model change does to a pinned agent's conversation, shown in its model picker and
 * kept with its project's other context settings.
 */
export function ModelChangeSetting({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const labelId = useId();
  const { environmentId } = threadRef;
  const thread = useQuietThreadShell(threadRef);
  const project = useProject(
    thread === null ? null : { environmentId, projectId: thread.projectId },
  );
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { updateProjectGroup } = useProjectGroupUpdate();
  if (thread === null || project === null || !isPinnedAgentThread(thread)) return null;
  const startsFresh = project.clearOnModelChange === true;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/70 bg-muted/40 px-3 py-1.5">
      <span id={labelId} className="text-muted-foreground text-xs">
        <T>When you change model</T>
      </span>
      <ToggleGroup
        aria-labelledby={labelId}
        disabled={!canOperate}
        value={[startsFresh ? "fresh" : "keep"]}
        onValueChange={(next) => {
          const choice = next[0];
          if (choice === undefined || (choice === "fresh") === startsFresh) return;
          void updateProjectGroup(
            [{ environmentId, id: project.id, environmentLabel: null }],
            { clearOnModelChange: choice === "fresh" },
            gt`Failed to save what happens when you change model`,
          );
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
