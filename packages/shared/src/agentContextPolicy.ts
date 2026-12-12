import {
  type IdleCompactionMode,
  isModelChange,
  isPinnedAgentThread,
  isPrimaryCoordinator,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderTurnTokenUsage,
  type ProjectClearAfterQuiet,
  type ProjectIdleCompaction,
  resolveIdleCompaction,
  type ServerSettings,
  threadNextModelSelection,
} from "@t3tools/contracts";

import { COMPACTION_SUGGESTION_MIN_TOKENS } from "./claudeCompaction.ts";

/**
 * Claude Code compacts this far short of its window (20k kept for the summary plus a 13k buffer):
 * Claude Code 2.1.305's getContextUsage reports a 150,000 window as a 117,000 threshold.
 */
export const CLAUDE_AUTO_COMPACT_RESERVE_TOKENS = 33_000;

/**
 * Fork: how far below Claude's auto-compact point a pinned agent starts its new session. It can
 * start only between turns, so this is room for one more turn: on FirstMate's thread, 95% of
 * 5,692 turns past 150k grew the context by under 26k (p90 17k, p99 64k; 4 Dec 2026).
 */
const NEW_SESSION_MARGIN_TOKENS = 30_000;

/**
 * Fork: the compaction window T3 gives Claude for a pinned agent set to start a new session when
 * its context fills, where Claude would otherwise pick its own (400k on a 1M model). Claude then
 * compacts at 434k, 97k past the new-session point below, so a turn that grows mid-turn (p99 64k)
 * still ends first and compaction stays a rare backstop.
 */
export const NEW_SESSION_AGENT_COMPACT_WINDOW_TOKENS = 467_000;

/**
 * Fork: where such an agent starts its new session under T3's window: 30k short of the 367k point
 * Claude picks on its own window, as before T3 moved Claude's point out.
 */
const NEW_SESSION_AGENT_THRESHOLD_TOKENS = 337_000;

/**
 * Idle compaction starts this long before the cache expires: enough for the session to resume and
 * send the compaction while the cache is still warm.
 */
export const IDLE_COMPACTION_LEAD_MS = 2 * 60_000;

/**
 * Fork: context below which a cold session is kept rather than replaced by a new one, beside
 * compaction's own floor (`COMPACTION_SUGGESTION_MIN_TOKENS`). FirstMate starts a session at
 * about 50k, so a new session well short of this frees little.
 */
export const NEW_SESSION_COLD_MIN_TOKENS = 130_000;

/**
 * Fork: the idle compaction mode a thread follows. FirstMate's main thread compacts before its
 * cache expires unless its project picks a mode.
 */
export function threadIdleCompaction(
  settings: Parameters<typeof resolveIdleCompaction>[0],
  thread: Pick<OrchestrationV2AppThread, "coordinator" | "crewOf" | "providerInstanceId">,
  projectIdleCompaction: ProjectIdleCompaction | undefined,
): IdleCompactionMode {
  return isPrimaryCoordinator(thread) && (projectIdleCompaction ?? "default") === "default"
    ? "beforeCacheExpires"
    : resolveIdleCompaction(settings, thread.providerInstanceId, projectIdleCompaction);
}

/**
 * Where Claude counts the context as full: the auto-compact point it reports, or else its window
 * less the reserve (also where it would compact were auto-compact on). Null with no window.
 */
export function claudeContextFullTokens(
  usage: Pick<OrchestrationV2ProviderTurnTokenUsage, "autoCompactThreshold" | "maxTokens">,
): number | null {
  if (usage.autoCompactThreshold !== undefined) return usage.autoCompactThreshold;
  return usage.maxTokens == null || usage.maxTokens <= CLAUDE_AUTO_COMPACT_RESERVE_TOKENS
    ? null
    : usage.maxTokens - CLAUDE_AUTO_COMPACT_RESERVE_TOKENS;
}

/** Fork: the context past which a pinned agent's session gives way to a new one. */
export function newSessionThresholdTokens(contextFullTokens: number): number {
  return contextFullTokens ===
    NEW_SESSION_AGENT_COMPACT_WINDOW_TOKENS - CLAUDE_AUTO_COMPACT_RESERVE_TOKENS
    ? NEW_SESSION_AGENT_THRESHOLD_TOKENS
    : Math.max(0, contextFullTokens - NEW_SESSION_MARGIN_TOKENS);
}

interface AgentContextProject {
  readonly clearAfterQuiet?: ProjectClearAfterQuiet | null | undefined;
  readonly idleCompaction?: ProjectIdleCompaction | undefined;
  readonly clearBeforeAutoCompact?: boolean | undefined;
  readonly clearOnModelChange?: boolean | undefined;
}

export type AgentContextFullChoice = "compact" | "newSession";
export type AgentCacheColdChoice = "compact" | "newSession" | "nothing";

/** Fork: what a pinned agent does when its context fills, from its project's setting. */
export function agentContextFullChoice(
  project: AgentContextProject | undefined,
): AgentContextFullChoice {
  return project?.clearBeforeAutoCompact === true ? "newSession" : "compact";
}

/**
 * Fork: whether changing this thread's model or account starts a new session rather than handing
 * its conversation over: a pinned agent whose project says so.
 */
export function startsFreshOnModelChange(
  thread: Parameters<typeof isPinnedAgentThread>[0],
  project: AgentContextProject | undefined,
): boolean {
  return project?.clearOnModelChange === true && isPinnedAgentThread(thread);
}

/**
 * Fork: whether the thread's next run starts a new session because `selection`, by default its
 * waiting pick, is another model or account than its session runs on.
 */
export function modelPickStartsFresh(
  thread: Parameters<typeof isPinnedAgentThread>[0] &
    Pick<OrchestrationV2AppThread, "modelSelection" | "modelPick">,
  project: AgentContextProject | undefined,
  selection: ModelSelection = threadNextModelSelection(thread),
): boolean {
  return (
    isModelChange(thread.modelSelection, selection) && startsFreshOnModelChange(thread, project)
  );
}

/**
 * Fork: what a pinned agent does when its cache goes cold. Compaction before the cache expires
 * comes first, so it wins over a new session when both are set; only Claude compacts.
 */
export function agentCacheCold(
  settings: Parameters<typeof resolveIdleCompaction>[0],
  thread: Pick<OrchestrationV2AppThread, "coordinator" | "crewOf" | "providerInstanceId">,
  project: AgentContextProject | undefined,
):
  | { readonly choice: "compact" }
  | { readonly choice: "newSession"; readonly after: ProjectClearAfterQuiet }
  | { readonly choice: "nothing" } {
  if (
    isClaudeInstance(settings, thread.providerInstanceId) &&
    threadIdleCompaction(settings, thread, project?.idleCompaction) === "beforeCacheExpires"
  ) {
    return { choice: "compact" };
  }
  const after = project?.clearAfterQuiet ?? null;
  return after === null ? { choice: "nothing" } : { choice: "newSession", after };
}

/**
 * Fork: the project settings that make `choice` what a pinned agent does when its cache goes
 * cold; only those that change. Leaving compaction turns idle compaction off, which also drops
 * the "When you return" offer; a new session keeps a quiet time the project already set.
 */
export function agentCacheColdPatch(
  choice: AgentCacheColdChoice,
  settings: Parameters<typeof resolveIdleCompaction>[0],
  thread: Pick<OrchestrationV2AppThread, "coordinator" | "crewOf" | "providerInstanceId">,
  project: AgentContextProject | undefined,
): {
  readonly idleCompaction?: ProjectIdleCompaction;
  readonly clearAfterQuiet?: ProjectClearAfterQuiet | null;
} {
  const idle = threadIdleCompaction(settings, thread, project?.idleCompaction);
  const after = project?.clearAfterQuiet ?? null;
  const idleCompaction: ProjectIdleCompaction | undefined =
    choice === "compact"
      ? idle === "beforeCacheExpires"
        ? undefined
        : "beforeCacheExpires"
      : idle === "off"
        ? undefined
        : "off";
  const clearAfterQuiet: ProjectClearAfterQuiet | null | undefined =
    choice === "newSession"
      ? after === null
        ? "cache"
        : undefined
      : after === null
        ? undefined
        : null;
  return {
    ...(idleCompaction === undefined ? {} : { idleCompaction }),
    ...(clearAfterQuiet === undefined ? {} : { clearAfterQuiet }),
  };
}

type AgentContextSettings = Parameters<typeof resolveIdleCompaction>[0];

/** Whether a provider instance runs Claude; the built-in instance has no settings entry. */
export function isClaudeInstance(
  settings: Pick<ServerSettings, "providerInstances">,
  instanceId: OrchestrationV2AppThread["providerInstanceId"],
): boolean {
  return Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]?.driver === "claudeAgent"
    : instanceId === "claudeAgent";
}

/** Fork: what a pinned agent's context window shows and sets for its two events. */
export interface AgentContextPolicy {
  readonly contextFull: {
    readonly choice: AgentContextFullChoice;
    /** Where Claude compacts, or null when it has not reported its window yet. */
    readonly compactAtTokens: number | null;
    readonly autoCompactOff: boolean;
    /** Where a finished turn starts a new session instead. */
    readonly newSessionAtTokens: number | null;
  };
  readonly cacheCold: {
    readonly choice: AgentCacheColdChoice;
    /** For a new session: when the session counts as cold. */
    readonly after: ProjectClearAfterQuiet | null;
    readonly compactLeadMinutes: number;
    readonly compactMinTokens: number;
    readonly newSessionMinTokens: number;
  };
}

/**
 * Fork: a pinned agent's two context events as its settings resolve them, or null for any other
 * thread, or one not on Claude. `usage` is the active session's latest report.
 */
export function resolveAgentContextPolicy(input: {
  readonly thread: Parameters<typeof isPinnedAgentThread>[0] &
    Pick<OrchestrationV2AppThread, "providerInstanceId">;
  readonly project: AgentContextProject | undefined;
  readonly settings: AgentContextSettings;
  readonly usage:
    | Pick<
        OrchestrationV2ProviderTurnTokenUsage,
        "autoCompactThreshold" | "autoCompactOff" | "maxTokens"
      >
    | null
    | undefined;
}): AgentContextPolicy | null {
  const { thread, project, settings, usage } = input;
  if (!isPinnedAgentThread(thread) || !isClaudeInstance(settings, thread.providerInstanceId)) {
    return null;
  }
  const fullTokens = usage == null ? null : claudeContextFullTokens(usage);
  const autoCompactOff = usage?.autoCompactOff === true;
  const cacheCold = agentCacheCold(settings, thread, project);
  return {
    contextFull: {
      choice: agentContextFullChoice(project),
      compactAtTokens: autoCompactOff ? null : fullTokens,
      autoCompactOff,
      newSessionAtTokens: fullTokens === null ? null : newSessionThresholdTokens(fullTokens),
    },
    cacheCold: {
      choice: cacheCold.choice,
      after: cacheCold.choice === "newSession" ? cacheCold.after : null,
      compactLeadMinutes: IDLE_COMPACTION_LEAD_MS / 60_000,
      compactMinTokens: COMPACTION_SUGGESTION_MIN_TOKENS,
      newSessionMinTokens: NEW_SESSION_COLD_MIN_TOKENS,
    },
  };
}
