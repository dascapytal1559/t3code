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
import { isPrimaryCoordinator, type ServerProvider } from "@t3tools/contracts";

/** Fork: how full the thread's current provider session is, as the desktop's context ring reads it. */
export function deriveThreadContextWindow(
  projection: EnvironmentThread["projection"] | null | undefined,
  visibleTurnItems: Parameters<typeof deriveLatestContextWindowSnapshot>[0],
): ContextWindowSnapshot | null {
  if (!projection) return null;
  const providerThread = projection.providerThreads.find(
    (thread) => thread.id === projection.thread.activeProviderThreadId,
  );
  return deriveLatestContextWindowSnapshot(
    visibleTurnItems,
    latestProviderTurnTokenUsage(projection.providerTurns, projection, providerThread),
    providerThread,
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
 * The context window's actions, by the desktop's rules: only FirstMate's main thread starts a new
 * session, and only a provider with `/compact` compacts. Either is null when not offered.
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
    startNewSession: isPrimaryCoordinator(thread) ? { blocked } : null,
    compact: compacts ? { blocked: blocked ?? (input.usedTokens > 0 ? null : "empty") } : null,
  };
}
