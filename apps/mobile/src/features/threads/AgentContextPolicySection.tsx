import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  OrchestrationV2ProviderTurnTokenUsage,
  ServerSettings,
} from "@t3tools/contracts";
import {
  agentCacheColdPatch,
  type AgentCacheColdChoice,
  type AgentContextFullChoice,
  resolveAgentContextPolicy,
} from "@t3tools/shared/agentContextPolicy";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { T, useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * Fork: a pinned agent's two context events in the phone's context sheet, as the desktop's context
 * ring shows them: what happens when context fills or the cache goes cold, and the choice, saved
 * in the agent's project settings.
 */
export function AgentContextPolicySection(props: {
  readonly environmentId: EnvironmentId;
  readonly thread: EnvironmentThreadShell;
  readonly usage: OrchestrationV2ProviderTurnTokenUsage | null;
  readonly settings: ServerSettings | undefined;
  readonly cannotChangeReason: string | null;
}) {
  const gt = useGT();
  const project = useAtomValue(
    environmentProjects.projectAtom({
      environmentId: props.environmentId,
      projectId: props.thread.projectId,
    }),
  );
  const updateProject = useAtomCommand(projectEnvironment.update, {
    label: "agent context settings",
    reportFailure: true,
  });
  if (props.settings === undefined || project === null) return null;
  const settings = props.settings;
  const policy = resolveAgentContextPolicy({
    thread: props.thread,
    project,
    settings,
    usage: props.usage,
  });
  if (policy === null) return null;
  const { contextFull, cacheCold } = policy;

  const save = (input: Omit<Parameters<typeof updateProject>[0]["input"], "projectId">) => {
    if (props.cannotChangeReason !== null || Object.keys(input).length === 0) return;
    void updateProject({
      environmentId: props.environmentId,
      input: { projectId: project.id, ...input },
    });
  };
  const chooseContextFull = (choice: AgentContextFullChoice) => {
    if (choice !== contextFull.choice) save({ clearBeforeAutoCompact: choice === "newSession" });
  };
  const chooseCacheCold = (choice: AgentCacheColdChoice) => {
    if (choice !== cacheCold.choice) {
      save(agentCacheColdPatch(choice, settings, props.thread, project));
    }
  };

  const contextFullDetail =
    contextFull.choice === "newSession"
      ? contextFull.newSessionAtTokens === null
        ? gt("A new session starts after a turn that ends near Claude's limit.")
        : gt("A new session starts after a turn that ends past ~{tokens}.", {
            tokens: formatTokens(contextFull.newSessionAtTokens),
          })
      : contextFull.autoCompactOff
        ? gt("Claude's auto-compact is off for this agent, so nothing happens.")
        : contextFull.compactAtTokens === null
          ? gt("Claude compacts when it nears its limit.")
          : gt("Claude compacts at ~{tokens}.", {
              tokens: formatTokens(contextFull.compactAtTokens),
            });
  const cacheColdDetail =
    cacheCold.choice === "compact"
      ? gt("Compacts {minutes} min before the cache expires, once past {tokens}.", {
          minutes: cacheCold.compactLeadMinutes,
          tokens: formatTokens(cacheCold.compactMinTokens),
        })
      : cacheCold.choice === "newSession"
        ? cacheCold.after === "cache" || cacheCold.after === null
          ? gt("A new session starts when the cache expires.")
          : gt("A new session starts after {minutes} min quiet.", { minutes: cacheCold.after })
        : gt("Nothing happens; the next turn re-reads the context uncached.");

  return (
    <View className="gap-3 pt-1">
      <View className="gap-1.5">
        <Text className="text-sm font-t3-medium text-foreground">
          <T>When context fills</T>
        </Text>
        <SegmentedControl<AgentContextFullChoice>
          size="compact"
          options={[
            {
              value: "compact",
              label: gt("Compact", { $context: "choice: compact the agent's context" }),
            },
            {
              value: "newSession",
              label: gt("New session", { $context: "choice: start the agent's new session" }),
            },
          ]}
          selected={contextFull.choice}
          onSelect={chooseContextFull}
        />
        <Text className="text-xs text-foreground-muted">{contextFullDetail}</Text>
      </View>
      <View className="gap-1.5">
        <Text className="text-sm font-t3-medium text-foreground">
          <T>When the cache goes cold</T>
        </Text>
        <SegmentedControl<AgentCacheColdChoice>
          size="compact"
          options={[
            {
              value: "compact",
              label: gt("Compact", { $context: "choice: compact the agent's context" }),
            },
            {
              value: "newSession",
              label: gt("New session", { $context: "choice: start the agent's new session" }),
            },
            {
              value: "nothing",
              label: gt("Nothing", { $context: "choice: do nothing when the cache goes cold" }),
            },
          ]}
          selected={cacheCold.choice}
          onSelect={chooseCacheCold}
        />
        <Text className="text-xs text-foreground-muted">{cacheColdDetail}</Text>
      </View>
      <Text className="text-xs text-foreground-muted">
        {props.cannotChangeReason ??
          gt("Saved in the {project} project's settings.", { project: project.title })}
      </Text>
    </View>
  );
}
