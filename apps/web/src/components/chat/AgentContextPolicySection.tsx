import type {
  AgentCacheColdChoice,
  AgentContextFullChoice,
  AgentContextPolicy,
} from "@t3tools/shared/agentContextPolicy";
import { T, useGT } from "gt-react";

import { formatContextWindowTokens } from "~/lib/contextWindow";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** Fork: a pinned agent's two context events, as its project settings resolve them. */
export interface AgentContextPolicyControl {
  readonly policy: AgentContextPolicy;
  readonly projectTitle: string;
  readonly disabledReason: string | null;
  readonly onContextFullChange: (choice: AgentContextFullChoice) => void;
  readonly onCacheColdChange: (choice: AgentCacheColdChoice) => void;
}

const isContextFullChoice = (value: unknown): value is AgentContextFullChoice =>
  value === "compact" || value === "newSession";
const isCacheColdChoice = (value: unknown): value is AgentCacheColdChoice =>
  value === "compact" || value === "newSession" || value === "nothing";

/** Fork: what a pinned agent does when its context fills or its cache goes cold, and the choice. */
export function AgentContextPolicySection({ control }: { control: AgentContextPolicyControl }) {
  const gt = useGT();
  const { contextFull, cacheCold } = control.policy;
  const disabled = control.disabledReason !== null;

  const contextFullDetail =
    contextFull.choice === "newSession"
      ? contextFull.newSessionAtTokens === null
        ? gt("A new session starts after a turn that ends near Claude's limit.")
        : gt("A new session starts after a turn that ends past ~{tokens}.", {
            tokens: formatContextWindowTokens(contextFull.newSessionAtTokens),
          })
      : contextFull.autoCompactOff
        ? gt("Claude's auto-compact is off for this agent, so nothing happens.")
        : contextFull.compactAtTokens === null
          ? gt("Claude compacts when it nears its limit.")
          : gt("Claude compacts at ~{tokens}.", {
              tokens: formatContextWindowTokens(contextFull.compactAtTokens),
            });
  const cacheColdDetail =
    cacheCold.choice === "compact"
      ? gt("Compacts {minutes} min before the cache expires, once past {tokens}.", {
          minutes: cacheCold.compactLeadMinutes,
          tokens: formatContextWindowTokens(cacheCold.compactMinTokens),
        })
      : cacheCold.choice === "newSession"
        ? cacheCold.after === "cache" || cacheCold.after === null
          ? gt("A new session starts when the cache expires.")
          : gt("A new session starts after {minutes} min quiet.", { minutes: cacheCold.after })
        : gt("Nothing happens; the next turn re-reads the context uncached.");

  return (
    <div className="mt-1 flex flex-col gap-2" data-testid="agent-context-policy">
      <div className="flex flex-col gap-1">
        <div className="font-medium text-muted-foreground text-xs">
          <T>When context fills</T>
        </div>
        <ToggleGroup
          aria-label={gt("When context fills")}
          className="w-full *:flex-1"
          disabled={disabled}
          value={[contextFull.choice]}
          onValueChange={(next) => {
            const value = next[0];
            if (isContextFullChoice(value) && value !== contextFull.choice)
              control.onContextFullChange(value);
          }}
        >
          <Toggle value="compact">
            <T context="choice: compact the agent's context">Compact</T>
          </Toggle>
          <Toggle value="newSession">
            <T context="choice: start the agent's new session">New session</T>
          </Toggle>
        </ToggleGroup>
        <div className="text-pretty text-secondary-label text-2xs">{contextFullDetail}</div>
      </div>
      <div className="flex flex-col gap-1">
        <div className="font-medium text-muted-foreground text-xs">
          <T>When the cache goes cold</T>
        </div>
        <ToggleGroup
          aria-label={gt("When the cache goes cold")}
          className="w-full *:flex-1"
          disabled={disabled}
          value={[cacheCold.choice]}
          onValueChange={(next) => {
            const value = next[0];
            if (isCacheColdChoice(value) && value !== cacheCold.choice)
              control.onCacheColdChange(value);
          }}
        >
          <Toggle value="compact">
            <T context="choice: compact the agent's context">Compact</T>
          </Toggle>
          <Toggle value="newSession">
            <T context="choice: start the agent's new session">New session</T>
          </Toggle>
          <Toggle value="nothing">
            <T context="choice: do nothing when the cache goes cold">Nothing</T>
          </Toggle>
        </ToggleGroup>
        <div className="text-pretty text-secondary-label text-2xs">{cacheColdDetail}</div>
      </div>
      <div className="text-pretty text-secondary-label text-2xs">
        {control.disabledReason ??
          gt("Saved in the {project} project's settings.", { project: control.projectTitle })}
      </div>
    </div>
  );
}
