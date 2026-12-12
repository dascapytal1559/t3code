import {
  type ChatAttachment,
  isCompactionCommandMessage,
  isModelChange,
  type ModelSelection,
  type OrchestrationV2Actor,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2CreationSource,
  type OrchestrationV2Notification,
  type OrchestrationV2ProviderThread,
  parseGoalCommand,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  claudeContextFullTokens,
  NEW_SESSION_COLD_MIN_TOKENS,
  newSessionThresholdTokens,
} from "@t3tools/shared/agentContextPolicy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  coldAtMs,
  type ColdClearRecords,
  type ColdClearRule,
  isSessionRotationMessage,
  latestSessionUsage,
} from "./ColdClear.ts";
import { isActiveRun, isNativeMaintenanceCommand } from "./CommandPolicy.ts";
import { type IdleCompactionRecords, idleThreadState } from "./IdleCompaction.ts";
import { isBufferedProviderNotification } from "./NotificationMailbox.ts";
import type { ProjectionStoreV2 } from "./ProjectionStore.ts";
import { cancelledBeforeStart } from "./RestartBackgroundNote.ts";

/**
 * Fork: when a thread's session gives way to a new one. `contextFull` for a pinned agent set to
 * start a new session when its context fills; `modelChange` for one set to when its model or
 * account changes; `coldRule` under the thread's cold-clear rule.
 */
export interface SessionRotationRule {
  readonly modelChange: boolean;
  readonly contextFull: boolean;
  readonly coldRule: ColdClearRule | undefined;
}

/**
 * Fork: why `providerThread`'s session should give way to a new one, from its latest usage: now,
 * once past the new-session point, or once cold at `atMs` if past `NEW_SESSION_COLD_MIN_TOKENS`.
 * Null when neither applies. Both the end of a turn (`sessionRotationDue`) and the start of one
 * (`startsFreshSession`) ask this.
 */
function sessionRotationReason(
  records: Pick<ColdClearRecords, "runs" | "providerTurns">,
  providerThread:
    | Pick<OrchestrationV2ProviderThread, "id" | "driver" | "nativeThreadRef">
    | undefined,
  rule: SessionRotationRule,
): { readonly reason: "context_full" } | { readonly reason: "cold"; readonly atMs: number } | null {
  const usage =
    providerThread === undefined
      ? undefined
      : latestSessionUsage(records.providerTurns, providerThread);
  if (rule.contextFull && providerThread?.driver === "claudeAgent" && usage !== undefined) {
    const fullTokens = claudeContextFullTokens(usage);
    if (fullTokens !== null && usage.usedTokens >= newSessionThresholdTokens(fullTokens)) {
      return { reason: "context_full" };
    }
  }
  if (rule.coldRule === undefined) return null;
  // A provider that reports no context size cannot be held to the floor, so it clears as before.
  if (usage !== undefined && usage.usedTokens < NEW_SESSION_COLD_MIN_TOKENS) return null;
  const atMs = coldAtMs(records, providerThread, rule.coldRule);
  return atMs === undefined ? null : { reason: "cold", atMs };
}

/**
 * Fork: when an idle pinned agent starts its own new session, or null: at a turn's end past the
 * new-session point, or once its session turns cold. One rotation's note never starts another.
 */
export function sessionRotationDue(
  records: IdleCompactionRecords,
  nowMs: number,
  rule: SessionRotationRule,
):
  | {
      readonly runId: IdleCompactionRecords["runs"][number]["id"];
      readonly reason: "context_full" | "model_changed";
    }
  | {
      readonly runId: IdleCompactionRecords["runs"][number]["id"];
      readonly reason: "cold";
      readonly atMs: number;
    }
  | null {
  // A turn asked for after the pick still ran in the old session (see `keepsModelPick`).
  const pick = records.thread.modelPick;
  if (rule.modelChange && pick !== undefined) {
    const ended = idleThreadState(records, nowMs, { orFailed: true });
    if (
      ended !== null &&
      DateTime.toEpochMillis(ended.latestRun.requestedAt) > Date.parse(pick.pickedAt)
    ) {
      return { reason: "model_changed", runId: ended.latestRun.id };
    }
  }
  const idle = idleThreadState(records, nowMs);
  if (idle === null || isSessionRotationMessage(idle.message.id)) return null;
  const due = sessionRotationReason(records, idle.providerThread, rule);
  return due === null ? null : { ...due, runId: idle.latestRun.id };
}

/**
 * Fork: whether the session was compacted after its latest usage, which then counts what is gone.
 * A copy prepared in the background takes over without a turn, so it reports no usage of its own.
 * Read once a rotation is otherwise due, as command projections leave compactions out.
 */
export const compactedSinceLatestUsage = Effect.fn("SessionRotation.compactedSinceLatestUsage")(
  function* (
    projections: Pick<ProjectionStoreV2["Service"], "getThreadRecords">,
    threadId: ThreadId,
    providerThreadId: OrchestrationV2ProviderThread["id"] | null | undefined,
    providerTurns: ColdClearRecords["providerTurns"],
  ) {
    if (providerThreadId == null) return false;
    const usage = latestSessionUsage(providerTurns, { id: providerThreadId });
    if (usage === undefined) return false;
    const measuredMs = Date.parse(usage.updatedAt);
    const { runs, turnItems } = yield* projections.getThreadRecords(
      threadId,
      ["runs", "turnItems"],
      {
        runStatuses: ["rolled_back"],
        turnItemTypes: ["compaction"],
        turnItemStatuses: ["completed"],
      },
    );
    const rolledBack = new Set(
      runs.flatMap((run) => (run.status === "rolled_back" ? [run.id] : [])),
    );
    return turnItems.some(
      (item) =>
        item.type === "compaction" &&
        item.providerThreadId === providerThreadId &&
        item.completedAt !== null &&
        DateTime.toEpochMillis(item.completedAt) > measuredMs &&
        !(item.runId !== null && rolledBack.has(item.runId)),
    );
  },
);

/** The input about to start a run, with the markers of a run it would continue. */
export interface FreshSessionInput {
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly createdBy: OrchestrationV2Actor;
  readonly creationSource: OrchestrationV2CreationSource;
  readonly modelSelection: ModelSelection;
  readonly freshContext?: boolean | undefined;
  readonly scheduledTaskId?: OrchestrationV2ConversationMessage["scheduledTaskId"];
  readonly notification?: OrchestrationV2Notification | undefined;
  readonly delegatedCompletion?:
    | OrchestrationV2ConversationMessage["delegatedCompletion"]
    | undefined;
  readonly restartContinuationOfRunId?: RunId | undefined;
  readonly usageLimitContinuationOfRunId?: RunId | undefined;
  readonly manualContinuationOfRunId?: RunId | undefined;
  readonly steerFollowUpOfRunId?: RunId | undefined;
}

/**
 * Fork: whether an input runs on the session's own model and leaves a model pick waiting. One
 * that belongs to that session does: a wake Claude has already answered inside it, its own
 * compaction, a turn a restart or usage limit cut, or a steer its turn declined. So does a
 * scheduled task's separate session. Resume is the user's, so it takes the pick.
 */
export function keepsModelPick(input: Omit<FreshSessionInput, "modelSelection">): boolean {
  return (
    isBufferedProviderNotification(input) ||
    isCompactionCommandMessage({ role: "user", ...input }) ||
    input.restartContinuationOfRunId !== undefined ||
    input.usageLimitContinuationOfRunId !== undefined ||
    input.steerFollowUpOfRunId !== undefined ||
    (input.freshContext === true && input.scheduledTaskId !== undefined)
  );
}

/** Fork: whether the thread has run, so a model change has a session to leave. */
export function sessionStarted(runs: ColdClearRecords["runs"]): boolean {
  return runs.some(
    (run) => run.status !== "queued" && run.status !== "rolled_back" && !cancelledBeforeStart(run),
  );
}

/**
 * Fork: why a run about to start should start a fresh session, or null: its model or account
 * differs from the session's, or the session it would resume should give way under `rule` (see
 * `sessionRotationReason`), past its new-session point or cold. Only an input that begins a new
 * exchange qualifies for the last two; one that continues work the old session started stays in it.
 */
export function startsFreshSession(
  { thread, runs, providerTurns, runtimeRequests, contextTransfers }: ColdClearRecords,
  providerThread:
    | Pick<
        OrchestrationV2ProviderThread,
        "id" | "driver" | "providerInstanceId" | "nativeThreadRef"
      >
    | undefined,
  input: FreshSessionInput,
  { nowMs, rule }: { readonly nowMs: number; readonly rule: SessionRotationRule },
): "model_changed" | "context_full" | "cold" | null {
  if (input.freshContext === true) return null;
  if (
    rule.modelChange &&
    isModelChange(thread.modelSelection, input.modelSelection) &&
    !keepsModelPick(input) &&
    // A pending fork or merge carries context this run was asked to take.
    !transferPending({ thread, contextTransfers }) &&
    sessionStarted(runs)
  ) {
    return "model_changed";
  }
  if (!rule.contextFull && rule.coldRule === undefined) return null;
  if (
    isNativeMaintenanceCommand(input) ||
    // Goal controls act on the old session's goal.
    parseGoalCommand(input) !== null ||
    input.delegatedCompletion !== undefined ||
    // T3's restart note is the only wake that begins an exchange; the rest report on old work,
    // and a provider-buffered wake's lives in the old session.
    (input.notification !== undefined && input.notification.source.kind !== "system") ||
    input.restartContinuationOfRunId !== undefined ||
    input.usageLimitContinuationOfRunId !== undefined ||
    input.manualContinuationOfRunId !== undefined ||
    input.steerFollowUpOfRunId !== undefined
  ) {
    return null;
  }
  if (sessionHoldsWork({ thread, runs, runtimeRequests, contextTransfers })) return null;
  // A provider switch re-reads no cache and hands the old context over on purpose.
  if (providerThread?.providerInstanceId !== input.modelSelection.instanceId) return null;
  const due = sessionRotationReason({ runs, providerTurns }, providerThread, rule);
  if (due === null || (due.reason === "cold" && nowMs < due.atMs)) return null;
  return due.reason;
}

/** Fork: work that keeps the thread's session as it is: a live run, a question, a fork or merge. */
function sessionHoldsWork({
  thread,
  runs,
  runtimeRequests,
  contextTransfers,
}: Pick<ColdClearRecords, "thread" | "runs" | "runtimeRequests" | "contextTransfers">): boolean {
  return (
    runs.some(isActiveRun) ||
    runtimeRequests.some((request) => request.status === "pending") ||
    transferPending({ thread, contextTransfers })
  );
}

function transferPending({
  thread,
  contextTransfers,
}: Pick<ColdClearRecords, "thread" | "contextTransfers">): boolean {
  return contextTransfers.some(
    (transfer) =>
      (transfer.type === "fork" || transfer.type === "merge_back") &&
      transfer.targetThreadId === thread.id &&
      transfer.status === "pending",
  );
}
