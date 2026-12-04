import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import {
  threadRuntimeIsActive,
  type EnvironmentThread,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { isPinnedAgentThread, type ServerProvider } from "@t3tools/contracts";

function activeProviderThread(projection: EnvironmentThread["projection"]) {
  return projection.providerThreads.find(
    (thread) => thread.id === projection.thread.activeProviderThreadId,
  );
}

/** The current provider session's latest usage report, with its auto-compact point. */
export function deriveThreadLatestTokenUsage(
  projection: EnvironmentThread["projection"] | null | undefined,
) {
  if (!projection) return null;
  return latestProviderTurnTokenUsage(
    projection.providerTurns,
    projection,
    activeProviderThread(projection),
  );
}

/** Fork: how full the thread's current provider session is, as the desktop's context ring reads it. */
export function deriveThreadContextWindow(
  projection: EnvironmentThread["projection"] | null | undefined,
  visibleTurnItems: Parameters<typeof deriveLatestContextWindowSnapshot>[0],
): ContextWindowSnapshot | null {
  if (!projection) return null;
  return deriveLatestContextWindowSnapshot(
    visibleTurnItems,
    deriveThreadLatestTokenUsage(projection),
    activeProviderThread(projection),
  );
}

/** The ring and the sheet show tenths below 10%, whole percents above. */
export function formatContextWindowPercentage(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (value < 10) return `${value.toFixed(1).replace(/\.0$/, "")}%`;
  return `${Math.round(value)}%`;
}

/** Why a context window action cannot run now. */
export type ThreadContextActionBlock = "permission" | "busy" | "offline" | "empty";

/**
 * The context window's actions, by the desktop's rules: only a pinned agent starts a new session,
 * and only a provider with `/compact` compacts. Either is null when not offered.
 */
export function resolveThreadContextActions(input: {
  readonly thread: Pick<
    EnvironmentThreadShell,
    | "runtime"
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "modelSelection"
    | "coordinator"
    | "crewOf"
    | "pinnedAt"
    | "lineage"
    | "delegatedFrom"
  > | null;
  readonly providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "slashCommands">>;
  readonly canOperateThread: boolean;
  readonly connected: boolean;
  readonly usedTokens: number;
}): {
  readonly startNewSession: { readonly blocked: ThreadContextActionBlock | null } | null;
  readonly compact: { readonly blocked: ThreadContextActionBlock | null } | null;
} {
  const { thread } = input;
  if (thread === null) return { startNewSession: null, compact: null };
  const busy =
    threadRuntimeIsActive(thread.runtime) ||
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput;
  const blocked: ThreadContextActionBlock | null = !input.canOperateThread
    ? "permission"
    : busy
      ? "busy"
      : !input.connected
        ? "offline"
        : null;
  const compacts =
    input.providers
      .find((provider) => provider.instanceId === thread.modelSelection.instanceId)
      ?.slashCommands.some((command) => command.name === "compact") === true;
  return {
    startNewSession: isPinnedAgentThread(thread) ? { blocked } : null,
    compact: compacts ? { blocked: blocked ?? (input.usedTokens > 0 ? null : "empty") } : null,
  };
}
