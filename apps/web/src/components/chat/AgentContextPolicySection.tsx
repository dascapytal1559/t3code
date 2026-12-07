import type {
  AgentCacheColdChoice,
  AgentContextFullChoice,
  AgentContextPolicy,
} from "@t3tools/shared/agentContextPolicy";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import { formatContextWindowTokens } from "~/lib/contextWindow";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useFormattingLocale } from "~/i18n/I18nProvider";

/** Fork: a pinned agent's two context events, as its project settings resolve them. */
export interface AgentContextPolicyControl {
  readonly policy: AgentContextPolicy;
  readonly projectTitle: string;
  readonly disabledReason: string | null;
  readonly onContextFullChange: (choice: AgentContextFullChoice) => void;
  readonly onCacheColdChange: (choice: AgentCacheColdChoice) => void;
}

const CONTEXT_FULL_CHOICES: readonly AgentContextFullChoice[] = ["compact", "newSession"];
const CACHE_COLD_CHOICES: readonly AgentCacheColdChoice[] = ["compact", "newSession", "nothing"];

/** Fork: what a pinned agent does when its context fills or its cache goes cold, and the choice. */
export function AgentContextPolicySection({ control }: { control: AgentContextPolicyControl }) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const { contextFull, cacheCold } = control.policy;
  const disabled = control.disabledReason !== null;

  const contextFullDetail =
    contextFull.choice === "newSession"
      ? contextFull.newSessionAtTokens === null
        ? gt`A new session starts after a turn that ends near Claude's limit.`
        : gt`A new session starts after a turn that ends past ~${{ tokens: formatContextWindowTokens(contextFull.newSessionAtTokens, formattingLocale) }}.`
      : contextFull.autoCompactOff
        ? gt`Claude's auto-compact is off for this agent, so nothing happens.`
        : contextFull.compactAtTokens === null
          ? gt`Claude compacts when it nears its limit.`
          : gt`Claude compacts at ~${{ tokens: formatContextWindowTokens(contextFull.compactAtTokens, formattingLocale) }}.`;
  const cacheColdDetail =
    cacheCold.choice === "compact"
      ? gt`Compacts ${{ minutes: cacheCold.compactLeadMinutes }} min before the cache expires, once past ${{ tokens: formatContextWindowTokens(cacheCold.compactMinTokens, formattingLocale) }}.`
      : cacheCold.choice === "newSession"
        ? cacheCold.after === "cache" || cacheCold.after === null
          ? gt`A new session starts when the cache expires, once past ${{ tokens: formatContextWindowTokens(cacheCold.newSessionMinTokens, formattingLocale) }}.`
          : gt`A new session starts after ${{ minutes: cacheCold.after }} min quiet, once past ${{ tokens: formatContextWindowTokens(cacheCold.newSessionMinTokens, formattingLocale) }}.`
        : gt`Nothing happens; the next turn re-reads the context uncached.`;

  const compactLabel = <T context="choice: compact the agent's context">Compact</T>;
  const newSessionLabel = <T context="choice: start the agent's new session">New session</T>;
  const contextFullLabels: Record<AgentContextFullChoice, ReactNode> = {
    compact: compactLabel,
    newSession: newSessionLabel,
  };
  const cacheColdLabels: Record<AgentCacheColdChoice, ReactNode> = {
    compact: compactLabel,
    newSession: newSessionLabel,
    nothing: <T context="choice: do nothing when the cache goes cold">Nothing</T>,
  };

  return (
    <div className="mt-1 flex flex-col gap-2" data-testid="agent-context-policy">
      <div className="flex flex-col gap-1">
        <div className="font-medium text-muted-foreground text-xs">
          <T>When context fills</T>
        </div>
        <Select
          disabled={disabled}
          value={contextFull.choice}
          onValueChange={(value) => {
            if (value !== null && value !== contextFull.choice) control.onContextFullChange(value);
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`When context fills`}>
            <SelectValue>{contextFullLabels[contextFull.choice]}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {CONTEXT_FULL_CHOICES.map((choice) => (
              <SelectItem key={choice} value={choice}>
                {contextFullLabels[choice]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <div className="text-pretty text-secondary-label text-2xs">{contextFullDetail}</div>
      </div>
      <div className="flex flex-col gap-1">
        <div className="font-medium text-muted-foreground text-xs">
          <T>When the cache goes cold</T>
        </div>
        <Select
          disabled={disabled}
          value={cacheCold.choice}
          onValueChange={(value) => {
            if (value !== null && value !== cacheCold.choice) control.onCacheColdChange(value);
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`When the cache goes cold`}>
            <SelectValue>{cacheColdLabels[cacheCold.choice]}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {CACHE_COLD_CHOICES.map((choice) => (
              <SelectItem key={choice} value={choice}>
                {cacheColdLabels[choice]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <div className="text-pretty text-secondary-label text-2xs">{cacheColdDetail}</div>
      </div>
      <div className="text-pretty text-secondary-label text-2xs">
        {control.disabledReason ??
          gt`Saved in the ${{ project: control.projectTitle }} project's settings.`}
      </div>
    </div>
  );
}
