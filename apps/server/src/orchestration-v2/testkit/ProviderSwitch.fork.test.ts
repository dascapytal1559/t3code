import { historyResponseItems } from "@t3tools/provider-core/server/handoffBudget";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  type ChatAttachment,
  EventId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2Command,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurnTokenUsage,
  type OrchestrationV2ThreadProjection,
  type ProjectClearAfterQuiet,
  ProjectId,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
  ProviderDriverKind,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import {
  ClaudeBackgroundWorkBlocksQueryReplacementError,
  ClaudeProviderCapabilitiesV2,
} from "../Adapters/ClaudeAdapterV2.ts";
import { CodexProviderCapabilitiesV2 } from "../Adapters/CodexAdapterV2.ts";
import * as EventSink from "../EventSink.ts";
import * as Orchestrator from "../Orchestrator.ts";
import * as EffectWorker from "../EffectWorker.ts";
import { isSessionRotationMessage } from "../ColdClear.ts";
import * as SessionRotationService from "../SessionRotationService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ProjectionStore from "../ProjectionStore.ts";
import type { UnsequencedProjectEvent } from "../../persistence/OrchestrationEventStore.ts";
import * as ProviderAdapterRegistry from "../ProviderAdapterRegistry.ts";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { CLAUDE_MODEL_SELECTION, CODEX_MODEL_SELECTION } from "./fixtures/shared.ts";
import * as ProviderReplayHarness from "./ProviderReplayHarness.ts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as EffectAcpErrors from "effect-acp/errors";

// Fork tests of FirstMate's and pinned agents' session rotation, cold-cache and context-fill new
// sessions, and busy-session retirement. They need an adapter that reports token usage and cache
// expiry per run, background work on its session, the sessions it closes, a held first turn, and
// project settings and a shifted clock, none of which the story stub adapter offers.

const CODEX_DRIVER = ProviderDriverKind.make("codex");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

interface CapturedTurn {
  readonly driver: ProviderDriverKind;
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly text: string;
  readonly modelSelection: ModelSelection;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly nativeThreadId?: string | null;
  readonly providerTurnOrdinal?: number;
  readonly nativeThreadHasTurns?: boolean;
}

function unimplemented(driver: ProviderDriverKind, detail: string) {
  return Effect.fail(new ProviderAdapter.ProviderAdapterProtocolError({ driver, detail }));
}

function makeTestAdapter(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly capabilities: OrchestrationV2ProviderCapabilities;
  readonly modelSelection: ModelSelection;
  readonly responseByRunOrdinal: Readonly<Record<number, string>>;
  readonly responseByThreadId?: Readonly<Record<string, Readonly<Record<number, string>>>>;
  readonly capturedTurns: Ref.Ref<ReadonlyArray<CapturedTurn>>;
  readonly injectedHistory?: Ref.Ref<ReadonlyArray<unknown>>;
  readonly failStartOnce?: Ref.Ref<boolean>;
  /** Like an ACP agent restarted under a loaded thread whose native session is gone. */
  readonly loseNativeSessionOnce?: Ref.Ref<boolean>;
  readonly lostNativeSessionCause?: unknown;
  readonly refuseStarts?: Ref.Ref<number>;
  readonly refusalCause?: unknown;
  readonly failInjectionOnce?: Ref.Ref<boolean>;
  readonly nativeThreadGeneration?: Ref.Ref<number>;
  readonly failResume?: boolean;
  readonly failResumeOnce?: Ref.Ref<boolean>;
  /** Like a replacement runtime whose initialize timed out. */
  readonly failForcedNativeThreadOnce?: Ref.Ref<boolean>;
  readonly initialContextUsage?: OrchestrationV2ProviderThread["contextUsage"];
  readonly getModelContextWindow?: (selection: ModelSelection) => number | undefined;
  readonly canReuseContextUsage?: ProviderAdapter.ProviderAdapterV2SessionRuntime["canReuseContextUsage"];
  readonly tokenUsageByRunOrdinal?: Readonly<
    Record<number, Omit<OrchestrationV2ProviderTurnTokenUsage, "updatedAt">>
  >;
  readonly failure?: ReturnType<typeof makeProviderFailure>;
  readonly rejectedNativeThreads?: Ref.Ref<ReadonlySet<string>>;
  readonly failedRunOrdinals?: ReadonlySet<number>;
  readonly promptDroppedRunOrdinals?: ReadonlySet<number>;
  readonly nativeTurnKept?: (nativeTurnId: string) => boolean;
  readonly brokenRunOrdinals?: ReadonlySet<number>;
  readonly interruptedRunOrdinals?: ReadonlySet<number>;
  readonly cancelledRunOrdinals?: ReadonlySet<number>;
  readonly holdRunOrdinal?: number;
  readonly pendingBackgroundWork?: Ref.Ref<boolean>;
  readonly subagentOnlyBackgroundWork?: boolean;
  readonly holdFirstTurn?: Deferred.Deferred<void>;
  readonly releaseFirstTurn?: Deferred.Deferred<void>;
  readonly failOpenSession?: boolean;
  readonly holdOpenSession?: Deferred.Deferred<void>;
  /** A tool call the held turn reports running before it holds. */
  readonly heldRunningToolCall?: {
    readonly id: TurnItemId;
    readonly toolName: string;
  };
  readonly backgroundTasksEndWithProcess?: true;
  readonly backgroundWork?: Ref.Ref<boolean>;
  readonly closedSessions?: Ref.Ref<ReadonlyArray<string>>;
  /** Like ACP: opening resumes the initial native id, and forcing a new thread restarts the runtime. */
  readonly runtimeStarts?: Ref.Ref<ReadonlyArray<string>>;
  // ACP cannot truncate, so its rollback answers with a fresh, empty native session.
  // Claude answers a rewind to the start of a thread with a new provider thread on an empty session.
  readonly rollbackTargets?: Array<ProviderAdapter.ProviderAdapterV2RollbackTarget>;
  readonly rollback?: "truncates" | "replaces_native_thread" | "replaces_provider_thread";
  readonly beforeForcedNativeThread?: Effect.Effect<void>;
  readonly unloadThread?: ProviderAdapter.ProviderAdapterV2SessionRuntime["unloadThread"];
}): ProviderAdapter.ProviderAdapterV2["Service"] {
  return {
    instanceId: input.instanceId,
    driver: input.driver,
    getCapabilities: () => Effect.succeed(input.capabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (sessionInput) =>
      Effect.gen(function* () {
        if (input.failOpenSession)
          return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
            driver: input.driver,
            providerSessionId: sessionInput.providerSessionId,
            cause: "Provider unavailable",
            requiresSignIn: true,
          });
        if (input.holdOpenSession !== undefined) yield* Deferred.await(input.holdOpenSession);
        const events = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        if (input.runtimeStarts !== undefined) {
          yield* Ref.update(input.runtimeStarts, (starts) => [
            ...starts,
            sessionInput.initialNativeThreadId ?? "new",
          ]);
        }
        if (input.closedSessions !== undefined) {
          const closedSessions = input.closedSessions;
          yield* Effect.addFinalizer(() =>
            Ref.update(closedSessions, (ids) => [...ids, sessionInput.providerSessionId]),
          );
        }
        const now = yield* DateTime.now;
        const providerSession: OrchestrationV2ProviderSession = {
          id: sessionInput.providerSessionId,
          driver: input.driver,
          providerInstanceId: input.instanceId,
          status: "ready",
          cwd: sessionInput.runtimePolicy.cwd ?? process.cwd(),
          model: input.modelSelection.model,
          capabilities: input.capabilities,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        };

        const runtime: ProviderAdapter.ProviderAdapterV2SessionRuntime = {
          instanceId: input.instanceId,
          driver: input.driver,
          providerSessionId: sessionInput.providerSessionId,
          providerSession,
          events: Stream.fromPubSub(events),
          ...(input.unloadThread === undefined ? {} : { unloadThread: input.unloadThread }),
          ...(input.backgroundTasksEndWithProcess === undefined
            ? {}
            : { backgroundTasksEndWithProcess: input.backgroundTasksEndWithProcess }),
          ...(input.pendingBackgroundWork === undefined
            ? {}
            : {
                hasPendingBackgroundWorkForThread: (_thread, options) =>
                  input.subagentOnlyBackgroundWork && options?.includeSubagents !== true
                    ? Effect.succeed(false)
                    : Ref.get(input.pendingBackgroundWork!),
              }),
          ...(input.getModelContextWindow === undefined
            ? {}
            : { getModelContextWindow: input.getModelContextWindow }),
          ...(input.canReuseContextUsage === undefined
            ? {}
            : { canReuseContextUsage: input.canReuseContextUsage }),
          ...(input.nativeTurnKept === undefined
            ? {}
            : {
                nativeTurnKept: ({ nativeTurnId }) =>
                  Effect.succeed(input.nativeTurnKept!(nativeTurnId)),
              }),
          ...(input.backgroundWork === undefined
            ? {}
            : {
                // Like Claude: native subagents are visible only to the session-wide
                // probe, never to the per-thread roster probe.
                hasPendingBackgroundWork: Ref.get(input.backgroundWork),
                hasPendingBackgroundWorkForThread: () => Effect.succeed(false),
              }),
          ensureThread: (threadInput) =>
            Effect.gen(function* () {
              if (threadInput.forceNewNativeThread && input.runtimeStarts !== undefined) {
                yield* Ref.update(input.runtimeStarts, (starts) => [...starts, "replacement"]);
              }
              if (threadInput.forceNewNativeThread && input.beforeForcedNativeThread !== undefined)
                yield* input.beforeForcedNativeThread;
              if (
                threadInput.forceNewNativeThread &&
                input.failForcedNativeThreadOnce !== undefined &&
                (yield* Ref.getAndSet(input.failForcedNativeThreadOnce, false))
              )
                return yield* unimplemented(input.driver, "initialize timed out");
              const createdAt = yield* DateTime.now;
              const generation =
                input.nativeThreadGeneration === undefined
                  ? ""
                  : `:${yield* Ref.getAndUpdate(input.nativeThreadGeneration, (value) => value + 1)}`;
              const nativeThreadId = `${input.driver}:${threadInput.threadId}${generation}`;
              return {
                id: ProviderThreadId.make(`provider-thread:${nativeThreadId}`),
                driver: input.driver,
                providerInstanceId: input.instanceId,
                providerSessionId: sessionInput.providerSessionId,
                appThreadId: threadInput.threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver: input.driver,
                  nativeId: nativeThreadId,
                  strength: "strong",
                },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                contextUsage: input.initialContextUsage ?? null,
                forkedFrom: null,
                createdAt,
                updatedAt: createdAt,
              } satisfies OrchestrationV2ProviderThread;
            }),
          resumeThread: ({ providerThread }) =>
            Effect.gen(function* () {
              if (
                (input.brokenRunOrdinals !== undefined && providerThread.status === "error") ||
                input.failResume ||
                (input.failResumeOnce !== undefined &&
                  (yield* Ref.getAndSet(input.failResumeOnce, false)))
              )
                return yield* unimplemented(input.driver, "simulated native resume failure");
              return providerThread;
            }),
          ...(input.injectedHistory === undefined
            ? {}
            : {
                injectHistory: (history: ProviderAdapter.ProviderAdapterV2HistoricalContext) =>
                  Ref.update(input.injectedHistory!, (current) => [
                    ...current,
                    ...historyResponseItems(history.messages, history.context),
                  ]).pipe(
                    Effect.andThen(
                      Effect.gen(function* () {
                        if (
                          input.failInjectionOnce !== undefined &&
                          (yield* Ref.getAndSet(input.failInjectionOnce, false))
                        )
                          return yield* unimplemented(
                            input.driver,
                            "lost injection acknowledgement",
                          );
                        return true;
                      }),
                    ),
                  ),
              }),
          compactThread: (turnInput) => runtime.startTurn(turnInput),
          startTurn: (turnInput) =>
            Effect.gen(function* () {
              if (
                input.failStartOnce !== undefined &&
                (yield* Ref.getAndSet(input.failStartOnce, false))
              )
                return yield* unimplemented(input.driver, "turn start failed after injection");
              if (
                input.loseNativeSessionOnce !== undefined &&
                (yield* Ref.getAndSet(input.loseNativeSessionOnce, false))
              )
                return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
                  driver: input.driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause:
                    input.lostNativeSessionCause ??
                    EffectAcpErrors.AcpRequestError.fromProtocolError(
                      {
                        code: -32603,
                        message: `Session not found: ${turnInput.providerThread.nativeThreadRef?.nativeId}`,
                      },
                      { method: "session/load" },
                    ),
                });
              if (
                input.refuseStarts !== undefined &&
                (yield* Ref.getAndUpdate(input.refuseStarts, (left) => Math.max(0, left - 1))) > 0
              )
                return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
                  driver: input.driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause:
                    input.refusalCause ?? new ClaudeBackgroundWorkBlocksQueryReplacementError(),
                });
              yield* Effect.yieldNow;
              yield* Ref.update(input.capturedTurns, (turns) => [
                ...turns,
                {
                  driver: input.driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  text: turnInput.message.text,
                  modelSelection: turnInput.modelSelection,
                  attachments: turnInput.message.attachments,
                  nativeThreadId: turnInput.providerThread.nativeThreadRef?.nativeId ?? null,
                  providerTurnOrdinal: turnInput.providerTurnOrdinal,
                  ...(turnInput.nativeThreadHasTurns === undefined
                    ? {}
                    : { nativeThreadHasTurns: turnInput.nativeThreadHasTurns }),
                },
              ]);
              const providerTurnId = ProviderTurnId.make(
                `provider-turn:${input.driver}:${turnInput.threadId}:${turnInput.runOrdinal}`,
              );
              if (
                turnInput.runOrdinal === (input.holdRunOrdinal ?? 1) &&
                input.holdFirstTurn !== undefined
              ) {
                if (input.heldRunningToolCall !== undefined) {
                  const startedAt = yield* DateTime.now;
                  yield* PubSub.publish(events, {
                    type: "provider_turn.updated",
                    driver: input.driver,
                    providerTurn: {
                      id: providerTurnId,
                      providerThreadId: turnInput.providerThread.id,
                      nodeId: turnInput.rootNodeId,
                      runAttemptId: turnInput.attemptId,
                      nativeTurnRef: null,
                      ordinal: turnInput.runOrdinal,
                      status: "running",
                      startedAt,
                      completedAt: null,
                    },
                  });
                  yield* PubSub.publish(events, {
                    type: "turn_item.updated",
                    driver: input.driver,
                    turnItem: {
                      id: input.heldRunningToolCall.id,
                      threadId: turnInput.threadId,
                      runId: turnInput.runId,
                      nodeId: turnInput.rootNodeId,
                      providerThreadId: turnInput.providerThread.id,
                      providerTurnId,
                      nativeItemRef: null,
                      parentItemId: null,
                      ordinal: turnInput.runOrdinal * 100 + 1,
                      status: "running",
                      title: null,
                      startedAt,
                      completedAt: null,
                      updatedAt: startedAt,
                      type: "dynamic_tool",
                      toolName: input.heldRunningToolCall.toolName,
                      input: {},
                    },
                  });
                }
                yield* Deferred.succeed(input.holdFirstTurn, undefined);
                if (input.releaseFirstTurn === undefined) return;
                yield* Deferred.await(input.releaseFirstTurn);
              }
              const eventTime = yield* DateTime.now;
              const nativeThreadId = turnInput.providerThread.nativeThreadRef?.nativeId ?? "";
              if (
                input.rejectedNativeThreads &&
                input.failedRunOrdinals?.has(turnInput.runOrdinal)
              ) {
                yield* Ref.update(
                  input.rejectedNativeThreads,
                  (ids) => new Set([...ids, nativeThreadId]),
                );
              }
              const rejectedHistory =
                input.rejectedNativeThreads !== undefined &&
                (yield* Ref.get(input.rejectedNativeThreads)).has(nativeThreadId);
              const terminalStatus =
                input.failedRunOrdinals?.has(turnInput.runOrdinal) || rejectedHistory
                  ? "failed"
                  : input.interruptedRunOrdinals?.has(turnInput.runOrdinal)
                    ? "interrupted"
                    : input.cancelledRunOrdinals?.has(turnInput.runOrdinal)
                      ? "cancelled"
                      : "completed";
              const response =
                input.responseByThreadId?.[turnInput.threadId]?.[turnInput.runOrdinal] ??
                input.responseByRunOrdinal[turnInput.runOrdinal] ??
                `${input.driver} response for run ${turnInput.runOrdinal}`;
              const providerEvents: ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event> = [
                {
                  type: "provider_turn.updated",
                  driver: input.driver,
                  providerTurn: {
                    id: providerTurnId,
                    providerThreadId: turnInput.providerThread.id,
                    nodeId: turnInput.rootNodeId,
                    runAttemptId: turnInput.attemptId,
                    nativeTurnRef: {
                      driver: input.driver,
                      nativeId: `native-turn:${turnInput.threadId}:${turnInput.runOrdinal}`,
                      strength: "strong",
                    },
                    ordinal: turnInput.runOrdinal,
                    status: terminalStatus,
                    startedAt: eventTime,
                    completedAt: eventTime,
                    ...(input.promptDroppedRunOrdinals?.has(turnInput.runOrdinal)
                      ? { promptDropped: true as const }
                      : {}),
                  },
                },
                {
                  type: "turn_item.updated",
                  driver: input.driver,
                  turnItem: {
                    id: TurnItemId.make(
                      `turn-item:${input.driver}:${turnInput.threadId}:${turnInput.runOrdinal}:assistant`,
                    ),
                    threadId: turnInput.threadId,
                    runId: turnInput.runId,
                    nodeId: turnInput.rootNodeId,
                    providerThreadId: turnInput.providerThread.id,
                    providerTurnId,
                    nativeItemRef: null,
                    parentItemId: null,
                    ordinal: turnInput.runOrdinal * 100 + 1,
                    status: terminalStatus,
                    title: null,
                    startedAt: eventTime,
                    completedAt: eventTime,
                    updatedAt: eventTime,
                    type: "assistant_message",
                    messageId: MessageId.make(
                      `message:${input.driver}:${turnInput.threadId}:${turnInput.runOrdinal}:assistant`,
                    ),
                    text: rejectedHistory ? "" : response,
                    streaming: false,
                  },
                },
                {
                  type: "turn.terminal",
                  driver: input.driver,
                  providerThreadId: turnInput.providerThread.id,
                  providerTurnId,
                  runOrdinal: turnInput.runOrdinal,
                  ...(terminalStatus === "failed"
                    ? {
                        status: terminalStatus,
                        failureItemOrdinal: turnInput.runOrdinal * 100 + 2,
                        failure:
                          input.failure ??
                          makeProviderFailure({
                            message: "Simulated provider failure.",
                            code: "simulated_failure",
                            class: "provider_error",
                          }),
                      }
                    : { status: terminalStatus, failure: null }),
                  threadDisposition: input.brokenRunOrdinals?.has(turnInput.runOrdinal)
                    ? "broken"
                    : "reusable",
                  ...(input.promptDroppedRunOrdinals?.has(turnInput.runOrdinal)
                    ? { promptDropped: true as const }
                    : {}),
                },
              ];
              const reportedUsage = input.tokenUsageByRunOrdinal?.[turnInput.runOrdinal];
              const turnEvent = providerEvents[0];
              if (reportedUsage && turnEvent?.type === "provider_turn.updated") {
                yield* PubSub.publish(events, {
                  ...turnEvent,
                  providerTurn: {
                    ...turnEvent.providerTurn,
                    status: "running",
                    completedAt: null,
                    tokenUsage: { ...reportedUsage, updatedAt: DateTime.formatIso(eventTime) },
                  },
                });
              }
              if (input.brokenRunOrdinals?.has(turnInput.runOrdinal)) {
                yield* PubSub.publish(events, {
                  type: "provider_thread.updated",
                  driver: input.driver,
                  providerThread: {
                    ...turnInput.providerThread,
                    status: "error",
                    updatedAt: eventTime,
                  },
                });
              }
              for (const event of providerEvents) {
                yield* PubSub.publish(events, event);
              }
            }),
          steerTurn: () => Effect.void,
          interruptTurn: () => Effect.void,
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () =>
            unimplemented(input.driver, "readThreadSnapshot unused in provider switch test"),
          rollbackThread: ({ providerThread, target }) => {
            input.rollbackTargets?.push(target);
            return input.rollback === undefined
              ? unimplemented(input.driver, "rollbackThread unused in provider switch test")
              : Effect.succeed({
                  providerThread:
                    input.rollback === "truncates" || providerThread.nativeThreadRef === null
                      ? providerThread
                      : {
                          ...providerThread,
                          ...(input.rollback === "replaces_provider_thread"
                            ? {
                                id: ProviderThreadId.make(`${providerThread.id}:after-rollback`),
                                firstRunOrdinal: null,
                                lastRunOrdinal: null,
                              }
                            : {}),
                          nativeThreadRef: {
                            ...providerThread.nativeThreadRef,
                            nativeId: `${providerThread.nativeThreadRef.nativeId}:after-rollback`,
                          },
                          nativeConversationHeadRef: null,
                        },
                  providerTurns: [],
                  messages: [],
                  runtimeRequests: [],
                });
          },
          forkThread: () =>
            unimplemented(input.driver, "forkThread unused in provider switch test"),
        };
        return runtime;
      }),
  };
}

const waitForThread = Effect.fn("ProviderSwitchTest.waitForThread")(function* (
  targetThreadId: ThreadId,
  isReached: (projection: OrchestrationV2ThreadProjection) => boolean,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const afterSequence = yield* eventSink.latestSequence();
  const current = yield* orchestrator.getThreadProjection(targetThreadId);
  if (isReached(current)) {
    return current;
  }
  // Projections commit with their events, so each later event is the only time to re-read.
  const [reached] = yield* eventSink.stream({ afterSequence }).pipe(
    Stream.mapEffect(() => orchestrator.getThreadProjection(targetThreadId)),
    Stream.filter(isReached),
    Stream.take(1),
    Stream.runCollect,
  );
  if (reached === undefined) {
    return yield* Effect.die(
      new Error("Provider switch test event stream ended before the thread got there"),
    );
  }
  return reached;
});
const waitForIdle = (targetThreadId: ThreadId) =>
  waitForThread(targetThreadId, (projection) =>
    projection.runs.every(
      (run) => !["queued", "starting", "running", "waiting"].includes(run.status),
    ),
  );

describe("orchestration v2 provider switching (fork)", () => {
  it.live.each([
    ["immediately", { queued: false }],
    ["behind a running turn", { queued: true }],
  ] as const)(
    "starts a fresh provider session %s on FirstMate's main thread and retires its busy old session",
    ([, { queued }]) =>
      Effect.gen(function* () {
        const key = `${queued ? "queued" : "immediate"}-coordinator`;
        const cwd = yield* checkpointWorkspace(`fresh-context-${key}`);
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
        // The old session still runs background work; FirstMate's main thread retires it anyway.
        const backgroundWork = yield* Ref.make(true);
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const layerRegistry = ProviderAdapterRegistry.layerFromAdapters([
          makeTestAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilitiesV2,
            modelSelection: CLAUDE_MODEL_SELECTION,
            responseByRunOrdinal: {},
            capturedTurns,
            closedSessions,
            backgroundWork,
            nativeThreadGeneration: yield* Ref.make(0),
            ...(queued
              ? { holdFirstTurn: started, releaseFirstTurn: release, holdRunOrdinal: 2 }
              : {}),
          }),
          makeTestAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilitiesV2,
            modelSelection: CODEX_MODEL_SELECTION,
            responseByRunOrdinal: {},
            capturedTurns,
          }),
        ]);
        const freshThreadId = ThreadId.make(`thread:fresh-context:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const send = (
            name: string,
            modelSelection: ModelSelection,
            options: { readonly freshContext?: boolean } = {},
          ) =>
            orchestrator.dispatch({
              type: "message.dispatch",
              createdBy: "user",
              creationSource: "web",
              commandId: CommandId.make(`command:fresh-context:${key}:${name}`),
              threadId: freshThreadId,
              messageId: MessageId.make(`message:fresh-context:${key}:${name}`),
              text: `Prompt ${name}`,
              attachments: [],
              modelSelection,
              ...options,
              // A fresh send must never steer the running turn.
              deliveryIntent: "auto",
              dispatchMode: { type: "start_immediately" },
            });
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`command:fresh-context:${key}:create`),
            threadId: freshThreadId,
            projectId: ProjectId.make(`project:fresh-context:${key}`),
            title: "Fresh context",
            modelSelection: CLAUDE_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make(`command:fresh-context:${key}:pin`),
            threadId: freshThreadId,
            coordinator: true,
          });
          // Codex keeps a native thread from before the fresh run that must not resume.
          yield* send("zero", CODEX_MODEL_SELECTION);
          yield* worker.drain();
          yield* waitForIdle(freshThreadId);
          yield* send("alpha", CLAUDE_MODEL_SELECTION);
          if (queued) {
            yield* Deferred.await(started);
            yield* worker.drain();
          } else {
            yield* worker.drain();
            yield* waitForIdle(freshThreadId);
          }
          const firstSession = (yield* orchestrator.getThreadProjection(
            freshThreadId,
          )).providerSessions.find(
            (session) => session.providerInstanceId === CLAUDE_MODEL_SELECTION.instanceId,
          )!;
          yield* send("beta", CLAUDE_MODEL_SELECTION, { freshContext: true });
          if (queued) {
            // Queued before the fresh run started, so it is bound to the old conversation.
            yield* send("gamma", CLAUDE_MODEL_SELECTION);
            const waiting = yield* orchestrator.getThreadProjection(freshThreadId);
            assert.deepEqual(
              waiting.runs.map((run) => run.status),
              ["completed", "running", "queued", "queued"],
            );
            // Steering would send it into the conversation it is meant to leave.
            const promoted = yield* orchestrator
              .dispatch({
                type: "queued-message.promote-to-steer",
                commandId: CommandId.make(`command:fresh-context:${key}:promote`),
                threadId: freshThreadId,
                queuedRunId: waiting.runs.find((run) => run.freshContext === true)!.id,
                targetRunId: waiting.runs.find((run) => run.status === "running")!.id,
              })
              .pipe(Effect.flip);
            assert.instanceOf(promoted, Orchestrator.OrchestratorDispatchError);
            assert.include(String(promoted.cause), "fresh session");
            yield* Deferred.succeed(release, undefined);
          }
          yield* worker.drain();
          yield* waitForIdle(freshThreadId);
          // Claude hosts one native thread per session, so the old one is closed. A busy one
          // left running would wake on its background work outside the new conversation.
          assert.deepEqual(yield* Ref.get(closedSessions), [firstSession.id]);
          yield* Ref.set(backgroundWork, false);
          yield* send("delta", CODEX_MODEL_SELECTION);
          yield* worker.drain();
          yield* waitForIdle(freshThreadId);
          yield* worker.drain();
          const projection = yield* orchestrator.getThreadProjection(freshThreadId);
          const turns = yield* Ref.get(capturedTurns);
          const turnFor = (name: string) =>
            turns.find((turn) => turn.text.endsWith(`Prompt ${name}`))!;

          const freshRun = projection.runs.find(
            (run) => run.userMessageId === `message:fresh-context:${key}:beta`,
          )!;
          assert.isTrue(freshRun.freshContext);
          assert.equal(freshRun.contextHandoffId, null);
          assert.isTrue(
            projection.turnItems.some(
              (item) =>
                item.type === "user_message" &&
                item.messageId === freshRun.userMessageId &&
                item.freshContext === true,
            ),
          );
          assert.notEqual(turnFor("beta").providerThreadId, turnFor("alpha").providerThreadId);
          assert.notEqual(turnFor("beta").nativeThreadId, turnFor("alpha").nativeThreadId);
          assert.equal(turnFor("beta").text, "Prompt beta");
          if (queued) {
            assert.equal(turnFor("gamma").providerThreadId, turnFor("beta").providerThreadId);
          }
          const codexTurn = turnFor("delta");
          assert.notEqual(codexTurn.providerThreadId, turnFor("zero").providerThreadId);
          assert.include(codexTurn.text, "Prompt beta");
          assert.notInclude(codexTurn.text, "Prompt alpha");
          assert.notInclude(codexTurn.text, "Prompt zero");
          assert.equal(projection.contextHandoffs.at(-1)!.coveredRunOrdinals.from, 3);
        }).pipe(
          Effect.provide(
            ProviderReplayHarness.layerWithRegistry(
              {
                name: `fresh-context-${key}`,
                runtimePolicyOverride: {
                  cwd,
                  approvalPolicy: "never",
                  sandboxPolicy: {
                    type: "readOnly",
                    access: { type: "fullAccess" },
                    networkAccess: false,
                  },
                },
              },
              layerRegistry,
            ),
          ),
        );
      }),
  );

  const COLD_CACHE_EXPIRY = "2020-01-01T00:00:00.000Z";
  const coldCacheHarness = (
    name: string,
    cwd: string,
    {
      cacheExpiresAt,
      firstTurnUsage,
      ...adapter
    }: {
      readonly cacheExpiresAt: string;
      readonly capturedTurns: Ref.Ref<ReadonlyArray<CapturedTurn>>;
      readonly closedSessions: Ref.Ref<ReadonlyArray<string>>;
      readonly nativeThreadGeneration: Ref.Ref<number>;
      readonly holdFirstTurn?: Deferred.Deferred<void>;
      readonly releaseFirstTurn?: Deferred.Deferred<void>;
      readonly backgroundWork?: Ref.Ref<boolean>;
      readonly interruptedRunOrdinals?: ReadonlySet<number>;
      readonly rollback?: "truncates";
      readonly heldRunningToolCall?: { readonly id: TurnItemId; readonly toolName: string };
      /** The first run's usage, in place of a large session with no window. */
      readonly firstTurnUsage?: Omit<OrchestrationV2ProviderTurnTokenUsage, "updatedAt">;
    },
  ) =>
    ProviderReplayHarness.layerWithRegistry(
      {
        name,
        runtimePolicyOverride: {
          cwd,
          approvalPolicy: "never",
          sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
        },
      },
      ProviderAdapterRegistry.layerFromAdapters([
        makeTestAdapter({
          ...adapter,
          instanceId: CLAUDE_MODEL_SELECTION.instanceId,
          driver: CLAUDE_DRIVER,
          capabilities: ClaudeProviderCapabilitiesV2,
          modelSelection: CLAUDE_MODEL_SELECTION,
          responseByRunOrdinal: {},
          // The first run leaves a large session; only its usage reports a cache expiry.
          tokenUsageByRunOrdinal: {
            1: firstTurnUsage ?? { usedTokens: 250_000, promptCacheExpiresAt: cacheExpiresAt },
          },
        }),
        // Another account's provider, for a model change that leaves Claude.
        makeTestAdapter({
          instanceId: CODEX_MODEL_SELECTION.instanceId,
          driver: CODEX_DRIVER,
          capabilities: CodexProviderCapabilitiesV2,
          modelSelection: CODEX_MODEL_SELECTION,
          responseByRunOrdinal: {},
          capturedTurns: adapter.capturedTurns,
          ...(adapter.rollback === undefined ? {} : { rollback: adapter.rollback }),
        }),
      ]),
    );
  const coldCacheMessage = (
    key: string,
    name: string,
    kind: "web" | "mcp" | "restart-note" | "scheduled" | "clear" | "wake",
  ): Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }> => ({
    type: "message.dispatch",
    commandId: CommandId.make(`command:${key}:${name}`),
    threadId: ThreadId.make(`thread:${key}`),
    messageId: MessageId.make(`message:${key}:${name}`),
    text: `Prompt ${name}`,
    attachments: [],
    modelSelection: CLAUDE_MODEL_SELECTION,
    ...(kind === "restart-note" || kind === "wake"
      ? {
          createdBy: "agent",
          creationSource: "server",
          notification: {
            source: { kind: kind === "wake" ? "background_task" : "system" },
            outcome: "updated",
            summary: "Woke the thread",
          },
          dispatchMode: { type: "queue_after_active" },
        }
      : {
          createdBy: kind === "mcp" ? "agent" : "user",
          creationSource: kind === "mcp" ? "mcp" : "web",
          ...(kind === "scheduled"
            ? { scheduledTaskId: ScheduledTaskId.make(`scheduled:${key}`) }
            : {}),
          ...(kind === "clear" ? { freshContext: true } : {}),
          dispatchMode: { type: "queue_after_active" },
        }),
  });
  /** FirstMate's main thread, or with `pinnedOnly` a pinned agent that is not the coordinator. */
  const createColdCacheCoordinator = (key: string, cwd: string, pinnedOnly = false) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`command:${key}:create`),
        threadId: ThreadId.make(`thread:${key}`),
        projectId: ProjectId.make(`project:${key}`),
        title: "Firstmate",
        modelSelection: CLAUDE_MODEL_SELECTION,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
      });
      yield* orchestrator.dispatch(
        pinnedOnly
          ? {
              type: "thread.pin",
              commandId: CommandId.make(`command:${key}:pin`),
              threadId: ThreadId.make(`thread:${key}`),
            }
          : {
              type: "thread.metadata.update",
              commandId: CommandId.make(`command:${key}:pin`),
              threadId: ThreadId.make(`thread:${key}`),
              coordinator: true,
            },
      );
    });

  it.live.each<
    readonly [
      string,
      {
        readonly kind: Parameters<typeof coldCacheMessage>[2];
        readonly fresh: boolean;
        readonly background?: true;
      },
    ]
  >([
    ["a message from the web", { kind: "web", fresh: false }],
    ["a message an agent sent over MCP", { kind: "mcp", fresh: false }],
    ["T3's restart note", { kind: "restart-note", fresh: false }],
    ["a scheduled task", { kind: "scheduled", fresh: false }],
    ["a background wake", { kind: "wake", fresh: false }],
    ["an armed /clear", { kind: "clear", fresh: true }],
    [
      "an armed /clear while the old session runs background work",
      { kind: "clear", fresh: true, background: true },
    ],
  ])(
    "on FirstMate's thread after its cache went cold, %s starts a fresh session only when the user asked for one",
    ([, { kind, fresh, background }]) =>
      Effect.gen(function* () {
        const key = `cold-cache-${kind}${background ? "-background" : ""}`;
        const cwd = yield* checkpointWorkspace(key);
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
        const harness = coldCacheHarness(key, cwd, {
          cacheExpiresAt: COLD_CACHE_EXPIRY,
          capturedTurns,
          closedSessions,
          nativeThreadGeneration: yield* Ref.make(0),
          backgroundWork: yield* Ref.make(background === true),
        });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheCoordinator(key, cwd);
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* worker.drain();
          yield* waitForIdle(threadId);
          const firstSession = (yield* orchestrator.getThreadProjection(threadId))
            .providerSessions[0]!;
          yield* orchestrator.dispatch(coldCacheMessage(key, "beta", kind));
          yield* worker.drain();
          const projection = yield* waitForIdle(threadId);
          const run = projection.runs.find(
            (candidate) => candidate.userMessageId === `message:${key}:beta`,
          )!;
          // A wake's prompt shows as a notification row; both rows draw the divider.
          const item = projection.turnItems.find(
            (candidate) =>
              (candidate.type === "user_message" || candidate.type === "notification") &&
              candidate.runId === run.id,
          );
          assert.equal(run.status, "completed");
          assert.equal(run.freshContext === true, fresh);
          assert.deepEqual(
            item?.type === "user_message" || item?.type === "notification"
              ? [item.freshContext === true, item.freshContextReason]
              : "missing",
            [fresh, undefined],
          );
          const turns = yield* Ref.get(capturedTurns);
          const turnFor = (name: string) =>
            turns.find((turn) => turn.text.endsWith(`Prompt ${name}`))!;
          assert.equal(
            turnFor("beta").providerThreadId !== turnFor("alpha").providerThreadId,
            fresh,
          );
          assert.deepEqual(yield* Ref.get(closedSessions), fresh ? [firstSession.id] : []);
          if (!fresh) return;
          // The fresh session is now the thread's conversation, so the next message continues it.
          yield* orchestrator.dispatch(coldCacheMessage(key, "gamma", "web"));
          yield* worker.drain();
          const after = yield* waitForIdle(threadId);
          const gamma = after.runs.find((run) => run.userMessageId === `message:${key}:gamma`)!;
          assert.isUndefined(gamma.freshContext);
          assert.equal(
            (yield* Ref.get(capturedTurns)).find((turn) => turn.text.endsWith("Prompt gamma"))!
              .providerThreadId,
            turnFor("beta").providerThreadId,
          );
        }).pipe(Effect.provide(harness));
      }),
  );

  const rotateSession = (
    key: string,
    name: string,
    whenIdleAfterRunId?: RunId,
  ): OrchestrationV2Command => ({
    type: "thread.session.rotate",
    commandId: CommandId.make(`command:${key}:${name}`),
    threadId: ThreadId.make(`thread:${key}`),
    ...(whenIdleAfterRunId === undefined ? {} : { whenIdleAfterRunId }),
  });
  const rotationRun = (projection: OrchestrationV2ThreadProjection, key: string, name: string) =>
    projection.runs.find(
      (run) => run.userMessageId === `message:session-rotation:command:${key}:${name}`,
    );

  it.live.each<readonly [string, { readonly background?: true; readonly pinnedOnly?: true }]>([
    ["on FirstMate's thread with a warm cache", {}],
    ["on FirstMate's thread while the old session runs background work", { background: true }],
    ["on another pinned agent's thread", { pinnedOnly: true }],
  ])(
    "on an idle agent, Start a new session starts fresh %s, with a quiet run",
    ([, { background, pinnedOnly }]) =>
      Effect.gen(function* () {
        const key = `rotate-requested${background ? "-background" : ""}${pinnedOnly ? "-pinned" : ""}`;
        const cwd = yield* checkpointWorkspace(key);
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
        const harness = coldCacheHarness(key, cwd, {
          cacheExpiresAt: "2999-01-01T00:00:00.000Z",
          capturedTurns,
          closedSessions,
          nativeThreadGeneration: yield* Ref.make(0),
          backgroundWork: yield* Ref.make(background === true),
        });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheCoordinator(key, cwd, pinnedOnly === true);
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* worker.drain();
          yield* waitForIdle(threadId);
          // The run completes before its checkpoint capture; let the capture finish first.
          yield* worker.drain();
          const firstSession = (yield* orchestrator.getThreadProjection(threadId))
            .providerSessions[0]!;
          yield* orchestrator.dispatch(rotateSession(key, "rotate"));
          yield* worker.drain();
          const projection = yield* waitForIdle(threadId);
          const run = rotationRun(projection, key, "rotate");
          assert.deepEqual(yield* Ref.get(closedSessions), [firstSession.id]);
          assert.equal(run?.status, "completed");
          assert.equal(run?.freshContext, true);
          // regression: the new session's Working timer counted from the old session's turn.
          assert.isUndefined(run?.workStartedAt);
          const item = projection.turnItems.find(
            (candidate) => candidate.type === "notification" && candidate.runId === run?.id,
          );
          assert.deepEqual(
            item?.type === "notification"
              ? [item.source.kind, item.freshContext, item.freshContextReason]
              : "missing",
            ["system", true, undefined],
          );
          const turns = yield* Ref.get(capturedTurns);
          const noteTurn = turns.find((turn) => turn.text.includes("T3 started a new session"));
          const alphaTurn = turns.find((turn) => turn.text.endsWith("Prompt alpha"));
          assert.notEqual(noteTurn?.providerThreadId, alphaTurn?.providerThreadId);
          // The note's run is supervision, which ends without sound, notification, toast or badge.
          assert.equal(
            ProjectionStore.threadShellFromProjection(projection).latestRunSupervision,
            true,
          );
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live("drops an agent's own new session when a turn landed after its settings asked", () =>
    Effect.gen(function* () {
      const key = "rotate-when-idle-busy";
      const cwd = yield* checkpointWorkspace(key);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const harness = coldCacheHarness(key, cwd, {
        cacheExpiresAt: COLD_CACHE_EXPIRY,
        capturedTurns: yield* Ref.make<ReadonlyArray<CapturedTurn>>([]),
        closedSessions: yield* Ref.make<ReadonlyArray<string>>([]),
        nativeThreadGeneration: yield* Ref.make(0),
        holdFirstTurn: started,
        releaseFirstTurn: release,
      });
      const threadId = ThreadId.make(`thread:${key}`);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createColdCacheCoordinator(key, cwd);
        yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
        yield* Deferred.await(started);
        yield* worker.drain();
        // Decided on an earlier idle spell; the running turn landed since.
        const decidedOn = RunId.make(`run:${key}:earlier`);
        const dropped = yield* orchestrator
          .dispatch(rotateSession(key, "rotate", decidedOn))
          .pipe(Effect.flip);
        assert.equal(dropped._tag, "OrchestratorIdleWorkLandedError");
        yield* Deferred.succeed(release, undefined);
        yield* worker.drain();
        const projection = yield* waitForIdle(threadId);
        assert.isUndefined(rotationRun(projection, key, "rotate"));
        assert.equal(projection.runs.length, 1);
        // A drop is not recorded, so the same command still rotates once the thread is idle.
        yield* worker.drain();
        yield* orchestrator.dispatch(rotateSession(key, "rotate", projection.runs[0]!.id));
        yield* worker.drain();
        const rotated = yield* waitForIdle(threadId);
        assert.equal(rotationRun(rotated, key, "rotate")?.status, "completed");
      }).pipe(Effect.provide(harness));
    }),
  );

  it.live("never queues a requested new session behind FirstMate's running turn", () =>
    Effect.gen(function* () {
      const key = "rotate-busy";
      const cwd = yield* checkpointWorkspace(key);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const harness = coldCacheHarness(key, cwd, {
        cacheExpiresAt: COLD_CACHE_EXPIRY,
        capturedTurns: yield* Ref.make<ReadonlyArray<CapturedTurn>>([]),
        closedSessions: yield* Ref.make<ReadonlyArray<string>>([]),
        nativeThreadGeneration: yield* Ref.make(0),
        holdFirstTurn: started,
        releaseFirstTurn: release,
      });
      const threadId = ThreadId.make(`thread:${key}`);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createColdCacheCoordinator(key, cwd);
        yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
        yield* Deferred.await(started);
        yield* worker.drain();
        const refused = yield* orchestrator
          .dispatch(rotateSession(key, "rotate"))
          .pipe(Effect.flip);
        assert.include(String(refused.cause), "The agent is busy");
        yield* Deferred.succeed(release, undefined);
        yield* worker.drain();
        const projection = yield* waitForIdle(threadId);
        assert.isUndefined(rotationRun(projection, key, "rotate"));
        assert.equal(projection.runs.length, 1);
      }).pipe(Effect.provide(harness));
    }),
  );

  it.live("refuses a session rotation on a thread that isn't a pinned agent's", () =>
    Effect.gen(function* () {
      const key = "rotate-not-coordinator";
      const cwd = yield* checkpointWorkspace(key);
      const harness = coldCacheHarness(key, cwd, {
        cacheExpiresAt: COLD_CACHE_EXPIRY,
        capturedTurns: yield* Ref.make<ReadonlyArray<CapturedTurn>>([]),
        closedSessions: yield* Ref.make<ReadonlyArray<string>>([]),
        nativeThreadGeneration: yield* Ref.make(0),
      });
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`command:${key}:create`),
          threadId: ThreadId.make(`thread:${key}`),
          projectId: ProjectId.make(`project:${key}`),
          title: "Worker",
          modelSelection: CLAUDE_MODEL_SELECTION,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
        });
        const refused = yield* orchestrator
          .dispatch(rotateSession(key, "rotate"))
          .pipe(Effect.flip);
        assert.include(String(refused.cause), "Only a pinned agent's thread");
      }).pipe(Effect.provide(harness));
    }),
  );

  /** An unpinned thread in a project with its own Fresh session after quiet setting. */
  const createColdCacheProjectThread = (
    key: string,
    cwd: string,
    setting: ProjectClearAfterQuiet | null,
    agent?: { readonly clearBeforeAutoCompact?: boolean; readonly clearOnModelChange?: boolean },
  ) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const loggerProjectId = ProjectId.make(`project:${key}`);
      const acceptedAt = DateTime.makeUnsafe(Date.UTC(2026, 10, 16));
      const occurredAt = DateTime.formatIso(acceptedAt);
      const envelope = (name: string) =>
        ({
          eventId: EventId.make(`event:${key}:${name}`),
          aggregateKind: "project",
          aggregateId: loggerProjectId,
          occurredAt,
          commandId: CommandId.make(`command:${key}:${name}`),
          causationEventId: null,
          correlationId: null,
          metadata: {},
        }) as const;
      const commit = (name: string, event: UnsequencedProjectEvent) =>
        eventSink.commitProjectCommand({
          commandId: CommandId.make(`command:${key}:${name}`),
          projectId: loggerProjectId,
          commandType: event.type,
          acceptedAt,
          event,
        });
      yield* commit("project", {
        ...envelope("project"),
        type: "project.created",
        payload: {
          projectId: loggerProjectId,
          title: "Logger",
          workspaceRoot: cwd,
          defaultModelSelection: null,
          scripts: [],
          createdAt: occurredAt,
          updatedAt: occurredAt,
        },
      });
      yield* commit("setting", {
        ...envelope("setting"),
        type: "project.meta-updated",
        payload: {
          projectId: loggerProjectId,
          clearAfterQuiet: setting,
          ...agent,
          updatedAt: occurredAt,
        },
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`command:${key}:create`),
        threadId: ThreadId.make(`thread:${key}`),
        projectId: loggerProjectId,
        title: "Logger",
        modelSelection: CLAUDE_MODEL_SELECTION,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: cwd,
      });
      if (agent === undefined) return;
      yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(`command:${key}:pin`),
        threadId: ThreadId.make(`thread:${key}`),
        coordinator: true,
      });
    });

  // Claude's 400k window on a 1M model: it compacts at 367k, so a new session starts past 337k.
  const pastNewSessionPoint = {
    usedTokens: 340_000,
    maxTokens: 400_000,
    autoCompactThreshold: 367_000,
    promptCacheExpiresAt: "2999-01-01T00:00:00.000Z",
  } as const;

  it.live("starts a pinned agent's new session after a real turn ends past its point", () =>
    Effect.gen(function* () {
      const key = "context-full-turn-end";
      const cwd = yield* checkpointWorkspace(key);
      const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const harness = coldCacheHarness(key, cwd, {
        cacheExpiresAt: COLD_CACHE_EXPIRY,
        capturedTurns,
        closedSessions: yield* Ref.make<ReadonlyArray<string>>([]),
        nativeThreadGeneration: yield* Ref.make(0),
        firstTurnUsage: pastNewSessionPoint,
      });
      const threadId = ThreadId.make(`thread:${key}`);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createColdCacheProjectThread(key, cwd, null, { clearBeforeAutoCompact: true });
        // regression: the service decided as the run completed, while its checkpoint capture was
        // still pending, and the orchestrator dropped the rotation as busy work.
        const refusals: Array<string> = [];
        const service = yield* SessionRotationService.make.pipe(
          Effect.provideService(Orchestrator.OrchestratorV2, {
            ...orchestrator,
            dispatch: (command) =>
              orchestrator
                .dispatch(command)
                .pipe(Effect.tapError((error) => Effect.sync(() => refusals.push(error._tag)))),
          }),
          Effect.provide(ServerSettings.layerTest({ idleCompaction: "off" })),
        );
        yield* service.start();
        const rotationEnded = yield* orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) =>
              event.type === "run.updated" &&
              event.payload.status === "completed" &&
              isSessionRotationMessage(event.payload.userMessageId),
          ),
          Stream.runHead,
          Effect.timeout("10 seconds"),
          Effect.forkScoped,
        );
        yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
        yield* worker.drain();
        assert.isTrue(Option.isSome(yield* Fiber.join(rotationEnded)));
        // The rotation lined up behind the capture rather than waiting for a second try.
        assert.deepEqual(refusals, []);
        const projection = yield* waitForIdle(threadId);
        const rotation = projection.runs.find((run) => isSessionRotationMessage(run.userMessageId));
        assert.equal(rotation?.freshContext, true);
        assert.equal(projection.runs.length, 2);
        const turns = yield* Ref.get(capturedTurns);
        const noteTurn = turns.find((turn) => turn.text.includes("T3 started a new session"));
        const alphaTurn = turns.find((turn) => turn.text.endsWith("Prompt alpha"));
        assert.notEqual(noteTurn?.providerThreadId, alphaTurn?.providerThreadId);
      }).pipe(Effect.provide(harness), Effect.scoped);
    }),
  );

  it.live.each<
    readonly [
      string,
      {
        readonly kind: Parameters<typeof coldCacheMessage>[2];
        readonly fresh: boolean;
        readonly usedTokens?: number;
        readonly compacts?: true;
      },
    ]
  >([
    ["a message from the web starts fresh", { kind: "web", fresh: true }],
    ["T3's restart note starts fresh", { kind: "restart-note", fresh: true }],
    ["a scheduled task starts fresh", { kind: "scheduled", fresh: true }],
    ["a background wake stays in the old session", { kind: "wake", fresh: false }],
    [
      "a message below the point stays in the old session",
      { kind: "web", fresh: false, usedTokens: 330_000 },
    ],
    [
      "a message to an agent set to compact stays in the old session",
      { kind: "web", fresh: false, compacts: true },
    ],
  ])(
    "on a pinned agent past its new-session point, %s",
    ([, { kind, fresh, usedTokens, compacts }]) =>
      Effect.gen(function* () {
        const key = `context-full-turn-start-${kind}-${usedTokens ?? "past"}${compacts ? "-compacts" : ""}`;
        const cwd = yield* checkpointWorkspace(key);
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const harness = coldCacheHarness(key, cwd, {
          cacheExpiresAt: COLD_CACHE_EXPIRY,
          capturedTurns,
          closedSessions: yield* Ref.make<ReadonlyArray<string>>([]),
          nativeThreadGeneration: yield* Ref.make(0),
          firstTurnUsage: { ...pastNewSessionPoint, usedTokens: usedTokens ?? 340_000 },
        });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheProjectThread(key, cwd, null, {
            clearBeforeAutoCompact: compacts !== true,
          });
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* worker.drain();
          yield* waitForIdle(threadId);
          yield* orchestrator.dispatch(coldCacheMessage(key, "beta", kind));
          yield* worker.drain();
          const projection = yield* waitForIdle(threadId);
          const run = projection.runs.find(
            (candidate) => candidate.userMessageId === `message:${key}:beta`,
          )!;
          const item = projection.turnItems.find(
            (candidate) =>
              (candidate.type === "user_message" || candidate.type === "notification") &&
              candidate.runId === run.id,
          );
          assert.equal(run.status, "completed");
          assert.equal(run.freshContext === true, fresh);
          assert.deepEqual(
            item?.type === "user_message" || item?.type === "notification"
              ? [item.freshContext === true, item.freshContextFull]
              : "missing",
            [fresh, fresh ? true : undefined],
          );
          const turns = yield* Ref.get(capturedTurns);
          const turnFor = (name: string) =>
            turns.find((turn) => turn.text.endsWith(`Prompt ${name}`))!;
          assert.equal(
            turnFor("beta").providerThreadId !== turnFor("alpha").providerThreadId,
            fresh,
          );
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live.each<
    readonly [
      string,
      ProjectClearAfterQuiet | null,
      number,
      Record<string, unknown> | null,
      "compacted"?,
    ]
  >([
    ["clearing on cache expiry starts fresh", "cache", 0, { freshContextReason: "cache_expired" }],
    [
      "clearing after 10 quiet minutes starts fresh once they pass",
      10,
      11,
      { freshContextQuietMinutes: 10 },
    ],
    ["clearing after 10 quiet minutes keeps a session quiet for less", 10, 9, null],
    ["not clearing keeps its session", null, 0, null],
    // A prepared copy took over without a turn, so the last usage still counts the old context.
    ["clearing on cache expiry keeps a session compacted since", "cache", 0, null, "compacted"],
  ])("an unpinned thread with a cold cache in a project %s", (row) =>
    Effect.gen(function* () {
      const [, setting, quietMinutes, mark, compacted] = row;
      const fresh = mark !== null;
      const key = `cold-cache-project-${setting ?? "off"}-${quietMinutes}${compacted ? "-compacted" : ""}`;
      const cwd = yield* checkpointWorkspace(key);
      const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const harness = coldCacheHarness(key, cwd, {
        cacheExpiresAt: COLD_CACHE_EXPIRY,
        capturedTurns,
        closedSessions: yield* Ref.make<ReadonlyArray<string>>([]),
        nativeThreadGeneration: yield* Ref.make(0),
      });
      const threadId = ThreadId.make(`thread:${key}`);
      // Every fiber reads this clock, so the first exchange can run `quietMinutes` in the past.
      const clock = yield* Clock.Clock;
      let offsetMs = quietMinutes * 60_000;
      const shiftedClock = Object.assign(Object.create(clock) as Clock.Clock, {
        currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe() - offsetMs,
        currentTimeMillis: Effect.sync(() => clock.currentTimeMillisUnsafe() - offsetMs),
      });
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createColdCacheProjectThread(key, cwd, setting);
        yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
        yield* worker.drain();
        const before = yield* waitForIdle(threadId);
        offsetMs = 0;
        if (compacted) {
          const run = before.runs[0]!;
          const compactedAt = yield* DateTime.now;
          yield* (yield* EventSink.EventSinkV2).write({
            events: [
              {
                id: EventId.make(`event:${key}:compacted`),
                type: "turn-item.updated",
                threadId,
                runId: run.id,
                providerInstanceId: run.providerInstanceId,
                occurredAt: compactedAt,
                payload: {
                  id: TurnItemId.make(`item:${key}:compacted`),
                  threadId,
                  runId: run.id,
                  nodeId: run.rootNodeId,
                  providerThreadId: run.providerThreadId,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 1_000,
                  status: "completed",
                  title: "Context compacted",
                  startedAt: compactedAt,
                  completedAt: compactedAt,
                  updatedAt: compactedAt,
                  type: "compaction",
                  driver: CLAUDE_DRIVER,
                },
              },
            ],
          });
        }
        yield* orchestrator.dispatch(coldCacheMessage(key, "beta", "web"));
        yield* worker.drain();
        const projection = yield* waitForIdle(threadId);
        const run = projection.runs.find(
          (candidate) => candidate.userMessageId === `message:${key}:beta`,
        )!;
        const item = projection.turnItems.find(
          (candidate) => candidate.type === "user_message" && candidate.runId === run.id,
        );
        assert.equal(run.freshContext === true, fresh);
        assert.deepEqual(
          item?.type === "user_message"
            ? {
                freshContextReason: item.freshContextReason,
                freshContextQuietMinutes: item.freshContextQuietMinutes,
              }
            : "missing",
          { freshContextReason: undefined, freshContextQuietMinutes: undefined, ...mark },
        );
        const turns = yield* Ref.get(capturedTurns);
        const turnFor = (name: string) =>
          turns.find((turn) => turn.text.endsWith(`Prompt ${name}`))!;
        assert.equal(turnFor("beta").providerThreadId !== turnFor("alpha").providerThreadId, fresh);
      }).pipe(Effect.provide(harness), Effect.provideService(Clock.Clock, shiftedClock));
    }),
  );

  it.live.each([
    ["starts a held queue fresh once", false],
    ["keeps a held queue in a session still running background work", true],
  ] as const)("%s on a thread that clears on cache expiry", ([, background]) =>
    Effect.gen(function* () {
      const key = `cold-cache-queue${background ? "-background" : ""}`;
      const cwd = yield* checkpointWorkspace(key);
      const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const harness = coldCacheHarness(key, cwd, {
        cacheExpiresAt: COLD_CACHE_EXPIRY,
        capturedTurns,
        closedSessions,
        nativeThreadGeneration: yield* Ref.make(0),
        holdFirstTurn: started,
        releaseFirstTurn: release,
        backgroundWork: yield* Ref.make(background),
      });
      const threadId = ThreadId.make(`thread:${key}`);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createColdCacheProjectThread(key, cwd, "cache");
        yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
        yield* Deferred.await(started);
        yield* worker.drain();
        const firstSession = (yield* orchestrator.getThreadProjection(threadId))
          .providerSessions[0]!;
        // His message and an agent's arrive together behind the running turn.
        yield* orchestrator.dispatch(coldCacheMessage(key, "beta", "web"));
        yield* orchestrator.dispatch(coldCacheMessage(key, "gamma", "mcp"));
        yield* Deferred.succeed(release, undefined);
        yield* worker.drain();
        const projection = yield* waitForIdle(threadId);
        const runFor = (name: string) =>
          projection.runs.find((run) => run.userMessageId === `message:${key}:${name}`)!;
        assert.deepEqual(
          ["alpha", "beta", "gamma"].map((name) => [
            runFor(name).status,
            runFor(name).freshContext,
          ]),
          [
            ["completed", undefined],
            ["completed", background ? undefined : true],
            ["completed", undefined],
          ],
        );
        assert.equal(
          projection.turnItems.some(
            (item) =>
              item.type === "user_message" &&
              item.messageId === runFor("beta").userMessageId &&
              item.freshContextReason === "cache_expired",
          ),
          !background,
        );
        const turns = yield* Ref.get(capturedTurns);
        const turnFor = (name: string) =>
          turns.find((turn) => turn.text.endsWith(`Prompt ${name}`))!;
        assert.equal(
          turnFor("beta").providerThreadId !== turnFor("alpha").providerThreadId,
          !background,
        );
        assert.equal(turnFor("gamma").providerThreadId, turnFor("beta").providerThreadId);
        assert.deepEqual(yield* Ref.get(closedSessions), background ? [] : [firstSession.id]);
      }).pipe(Effect.provide(harness));
    }),
  );

  it.live(
    "resumes an interrupted turn a restart held in the old session after FirstMate's cache expired",
    () =>
      Effect.gen(function* () {
        const key = "cold-cache-held-resume";
        const cwd = yield* checkpointWorkspace(key);
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
        const harness = coldCacheHarness(key, cwd, {
          cacheExpiresAt: COLD_CACHE_EXPIRY,
          capturedTurns,
          closedSessions,
          nativeThreadGeneration: yield* Ref.make(0),
          interruptedRunOrdinals: new Set([1]),
        });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheCoordinator(key, cwd);
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* worker.drain();
          const interrupted = (yield* waitForIdle(threadId)).runs[0]!;
          assert.equal(interrupted.status, "interrupted");
          yield* orchestrator.requestRestart({ reason: "install build", requestedBy: "FirstMate" });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`command:${key}:resume`),
            threadId,
            messageId: MessageId.make(`message:${key}:resume`),
            manualContinuationOfRunId: interrupted.id,
            text: "Continue where you left off.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          assert.include((yield* orchestrator.getThreadProjection(threadId)).runs.at(-1), {
            status: "queued",
            restartHold: true,
          });
          yield* orchestrator.cancelRestart;
          yield* worker.drain();
          const resumed = (yield* waitForIdle(threadId)).runs.at(-1)!;
          assert.equal(resumed.manualContinuationOfRunId, interrupted.id);
          assert.isUndefined(resumed.freshContext);
          assert.equal(resumed.providerThreadId, interrupted.providerThreadId);
          assert.deepEqual(yield* Ref.get(closedSessions), []);
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live("keeps a requeued steer in the old session after FirstMate's cache expired", () =>
    Effect.gen(function* () {
      const key = "cold-cache-requeued-steer";
      const cwd = yield* checkpointWorkspace(key);
      const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
      const harness = coldCacheHarness(key, cwd, {
        cacheExpiresAt: COLD_CACHE_EXPIRY,
        capturedTurns,
        closedSessions,
        nativeThreadGeneration: yield* Ref.make(0),
      });
      const threadId = ThreadId.make(`thread:${key}`);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createColdCacheCoordinator(key, cwd);
        yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
        yield* worker.drain();
        const source = (yield* waitForIdle(threadId)).runs[0]!;
        // As requeueUnreadSteers and a declined steer's re-send do: a message on the ended run.
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`command:${key}:requeue`),
          threadId,
          messageId: source.userMessageId,
          steerFollowUpOfRunId: source.id,
          steerFollowUpAfterRunOrdinal: source.ordinal,
          text: "Prompt steer",
          attachments: [],
          modelSelection: CLAUDE_MODEL_SELECTION,
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        const followUp = (yield* waitForIdle(threadId)).runs.at(-1)!;
        assert.notEqual(followUp.id, source.id);
        assert.equal(followUp.status, "completed");
        assert.isUndefined(followUp.freshContext);
        assert.equal(followUp.providerThreadId, source.providerThreadId);
        assert.deepEqual(yield* Ref.get(closedSessions), []);
      }).pipe(Effect.provide(harness));
    }),
  );

  it.live(
    "starts a scheduled fresh run while the previous run's session still has background work and retires that session on FirstMate's main thread",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("scheduled-fresh-background-coordinator");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
        const backgroundWork = yield* Ref.make(false);
        const layerRegistry = ProviderAdapterRegistry.layerFromAdapters([
          makeTestAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilitiesV2,
            modelSelection: CLAUDE_MODEL_SELECTION,
            responseByRunOrdinal: {},
            capturedTurns,
            closedSessions,
            backgroundWork,
            nativeThreadGeneration: yield* Ref.make(0),
          }),
        ]);
        const threadId = ThreadId.make("thread:scheduled-fresh-background");
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          // The command ScheduledTaskService sends for a fresh-session schedule.
          const fire = (name: string) =>
            orchestrator.dispatch({
              type: "message.dispatch",
              createdBy: "user",
              creationSource: "web",
              commandId: CommandId.make(`scheduled-task:scheduled-fresh-background:${name}`),
              threadId,
              messageId: MessageId.make(`message:scheduled-fresh-background:${name}`),
              scheduledTaskId: ScheduledTaskId.make("scheduled-fresh-background"),
              text: `Scheduled ${name}`,
              attachments: [],
              modelSelection: CLAUDE_MODEL_SELECTION,
              freshContext: true,
              dispatchMode: { type: "queue_after_active" },
            });
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("command:scheduled-fresh-background:create"),
            threadId,
            projectId: ProjectId.make("project:scheduled-fresh-background"),
            title: "Scheduled fresh session",
            modelSelection: CLAUDE_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("command:scheduled-fresh-background:coordinator"),
            threadId,
            coordinator: true,
          });
          yield* fire("first");
          yield* worker.drain();
          const firstSession = (yield* waitForIdle(threadId)).providerSessions[0]!;
          // The first run left a background command running after its turn ended.
          yield* Ref.set(backgroundWork, true);
          yield* fire("second");
          yield* worker.drain();
          yield* waitForIdle(threadId);
          const turns = yield* Ref.get(capturedTurns);
          const turnFor = (name: string) =>
            turns.find((turn) => turn.text.endsWith(`Scheduled ${name}`));
          assert.isDefined(turnFor("second"));
          assert.notEqual(turnFor("second")!.nativeThreadId, turnFor("first")!.nativeThreadId);
          // FirstMate's main thread retires the busy session, or it keeps the session lock and
          // takes turns nobody sees.
          assert.deepEqual(yield* Ref.get(closedSessions), [firstSession.id]);
        }).pipe(
          Effect.provide(
            ProviderReplayHarness.layerWithRegistry(
              {
                name: "scheduled-fresh-background",
                runtimePolicyOverride: {
                  cwd,
                  approvalPolicy: "never",
                  sandboxPolicy: {
                    type: "readOnly",
                    access: { type: "fullAccess" },
                    networkAccess: false,
                  },
                },
              },
              layerRegistry,
            ),
          ),
        );
      }),
  );

  const OPUS_SELECTION = { ...CLAUDE_MODEL_SELECTION, model: "claude-opus-5-5" };
  const HIGH_EFFORT_SELECTION = {
    ...CLAUDE_MODEL_SELECTION,
    options: [{ id: "effort", value: "high" }],
  };
  const pickModel = (key: string, name: string, modelSelection: ModelSelection) => ({
    type: "thread.model-selection.set" as const,
    commandId: CommandId.make(`command:${key}:pick-${name}`),
    threadId: ThreadId.make(`thread:${key}`),
    modelSelection,
  });
  /** A message as an agent or the phone sends it, naming no model, so the thread's pick decides. */
  const plainMessage = (
    key: string,
    name: string,
    kind: Parameters<typeof coldCacheMessage>[2] = "web",
  ) => {
    const { modelSelection: _modelSelection, ...message } = coldCacheMessage(key, name, kind);
    return message;
  };
  const modelChangeHarness = Effect.fn("ProviderSwitchTest.modelChangeHarness")(function* (
    key: string,
    options: Partial<Parameters<typeof coldCacheHarness>[2]> = {},
  ) {
    const cwd = yield* checkpointWorkspace(key);
    const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const closedSessions = yield* Ref.make<ReadonlyArray<string>>([]);
    const harness = coldCacheHarness(key, cwd, {
      cacheExpiresAt: "2999-01-01T00:00:00.000Z",
      capturedTurns,
      closedSessions,
      nativeThreadGeneration: yield* Ref.make(0),
      ...options,
    });
    const turnFor = (name: string) =>
      Ref.get(capturedTurns).pipe(
        Effect.map((turns) => turns.find((turn) => turn.text.endsWith(`Prompt ${name}`))!),
      );
    return { cwd, capturedTurns, closedSessions, harness, turnFor };
  });
  const userItem = (projection: OrchestrationV2ThreadProjection, messageId: string) =>
    projection.turnItems.find(
      (item) =>
        (item.type === "user_message" || item.type === "notification") &&
        projection.runs.find((run) => run.id === item.runId)?.userMessageId === messageId,
    );

  it.live.each<
    readonly [
      string,
      {
        readonly picks: ReadonlyArray<ModelSelection>;
        readonly outcome: "fresh" | "same_session" | "handoff";
        readonly keepsConversation?: true;
        readonly kind?: "scheduled" | "wake";
        readonly background?: true;
      },
    ]
  >([
    [
      "another model of the same account starts fresh",
      { picks: [OPUS_SELECTION], outcome: "fresh" },
    ],
    ["another account's model starts fresh", { picks: [CODEX_MODEL_SELECTION], outcome: "fresh" }],
    [
      "a notification is the next message after the pick and starts fresh",
      { picks: [CODEX_MODEL_SELECTION], outcome: "fresh", kind: "wake" },
    ],
    [
      "a scheduled task in the conversation starts fresh",
      { picks: [OPUS_SELECTION], outcome: "fresh", kind: "scheduled" },
    ],
    [
      "the old session ends even while it runs background work",
      { picks: [OPUS_SELECTION], outcome: "fresh", background: true },
    ],
    ["a new effort keeps the session", { picks: [HIGH_EFFORT_SELECTION], outcome: "same_session" }],
    [
      "picking another model and then the first one again keeps the session",
      { picks: [CODEX_MODEL_SELECTION, CLAUDE_MODEL_SELECTION], outcome: "same_session" },
    ],
    [
      "another model stays in the session when the project keeps the conversation",
      { picks: [OPUS_SELECTION], outcome: "same_session", keepsConversation: true },
    ],
    [
      "another account takes a handoff when the project keeps the conversation",
      { picks: [CODEX_MODEL_SELECTION], outcome: "handoff", keepsConversation: true },
    ],
  ])(
    "on a pinned agent set to start fresh when its model changes, %s",
    ([name, { picks, outcome, keepsConversation, kind, background }]) =>
      Effect.gen(function* () {
        const key = `model-change-${name.replaceAll(/[^a-z]+/gu, "-")}`;
        const { cwd, closedSessions, harness, turnFor } = yield* modelChangeHarness(key, {
          backgroundWork: yield* Ref.make(background === true),
        });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheProjectThread(key, cwd, null, {
            clearOnModelChange: keepsConversation !== true,
          });
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* worker.drain();
          const firstSession = (yield* waitForIdle(threadId)).providerSessions[0]!;
          yield* worker.drain();
          for (const [index, selection] of picks.entries()) {
            yield* orchestrator.dispatch(pickModel(key, String(index), selection));
          }
          yield* worker.drain();
          const picked = yield* orchestrator.getThreadProjection(threadId);
          const target = picks.at(-1)!;
          if (outcome === "fresh") {
            // The pick alone starts nothing: the live session keeps its model until a run starts.
            assert.deepEqual(picked.thread.modelSelection, CLAUDE_MODEL_SELECTION);
            assert.deepEqual(picked.thread.modelPick?.modelSelection, target);
          } else {
            assert.deepEqual(picked.thread.modelSelection, target);
            assert.isUndefined(picked.thread.modelPick);
          }
          assert.equal(picked.runs.length, 1);
          assert.deepEqual(
            yield* Ref.get(closedSessions),
            outcome === "handoff" ? [firstSession.id] : [],
          );

          yield* orchestrator.dispatch(plainMessage(key, "beta", kind ?? "web"));
          yield* worker.drain();
          const projection = yield* waitForIdle(threadId);
          const run = projection.runs.at(-1)!;
          const fresh = outcome === "fresh";
          assert.equal(run.status, "completed");
          assert.equal(run.freshContext === true, fresh);
          assert.deepEqual(run.modelSelection, target);
          assert.deepEqual(projection.thread.modelSelection, target);
          assert.equal(projection.thread.providerInstanceId, target.instanceId);
          assert.isUndefined(projection.thread.modelPick);
          const item = userItem(projection, run.userMessageId);
          assert.equal(
            (item?.type === "user_message" || item?.type === "notification") &&
              item.freshContextModelChanged === true,
            fresh,
          );
          const alpha = yield* turnFor("alpha");
          const beta = yield* turnFor("beta");
          assert.deepEqual(beta.modelSelection, target);
          assert.equal(
            beta.providerThreadId === alpha.providerThreadId,
            outcome === "same_session",
          );
          // Nothing of the old conversation reaches a fresh session.
          assert.equal(beta.text.includes("Prompt alpha"), outcome === "handoff");
          assert.equal(run.contextHandoffId === null, outcome !== "handoff");
          assert.deepEqual(
            yield* Ref.get(closedSessions),
            outcome === "same_session" ? [] : [firstSession.id],
          );

          yield* orchestrator.dispatch(plainMessage(key, "gamma"));
          yield* worker.drain();
          assert.isUndefined((yield* waitForIdle(threadId)).runs.at(-1)!.freshContext);
          assert.equal((yield* turnFor("gamma")).providerThreadId, beta.providerThreadId);
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live.each([
    ["another model of the same account", OPUS_SELECTION],
    ["another account", CODEX_MODEL_SELECTION],
  ] as const)(
    "a pick of %s during a pinned agent's turn leaves the turn running and takes what waits behind it into one new session",
    ([name, target]) =>
      Effect.gen(function* () {
        const key = `model-change-running-${name.replaceAll(" ", "-")}`;
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const { cwd, capturedTurns, harness, turnFor } = yield* modelChangeHarness(key, {
          holdFirstTurn: started,
          releaseFirstTurn: release,
          heldRunningToolCall: { id: TurnItemId.make(`tool:${key}`), toolName: "search" },
        });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheProjectThread(key, cwd, null, { clearOnModelChange: true });
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* Deferred.await(started);
          yield* worker.drain();
          yield* waitForThread(
            threadId,
            ({ runs, providerTurns }) =>
              runs[0]!.status === "running" &&
              providerTurns.some((turn) => turn.status === "running"),
          );
          // Queued before the pick, naming the model the thread had then.
          yield* orchestrator.dispatch(coldCacheMessage(key, "beta", "web"));
          yield* orchestrator.dispatch(pickModel(key, "target", target));
          // A plain send no longer steers the running turn: it waits for the new session.
          yield* orchestrator.dispatch({
            ...plainMessage(key, "gamma", "mcp"),
            modelSelection: target,
            deliveryIntent: "auto",
          });
          // An explicit steer still reaches the turn, on the turn's own model.
          yield* orchestrator.dispatch({
            ...plainMessage(key, "steer"),
            modelSelection: target,
            deliveryIntent: "steer",
          });
          const held = yield* orchestrator.getThreadProjection(threadId);
          assert.deepEqual(
            held.runs.map((run) => run.status),
            ["running", "queued", "queued"],
          );
          assert.deepEqual(held.thread.modelSelection, CLAUDE_MODEL_SELECTION);
          assert.deepEqual(held.thread.modelPick?.modelSelection, target);
          assert.isTrue(
            held.turnItems.some(
              (item) =>
                item.type === "user_message" &&
                item.inputIntent === "steer" &&
                item.runId === held.runs[0]!.id,
            ),
          );
          yield* Deferred.succeed(release, undefined);
          yield* worker.drain();
          const projection = yield* waitForIdle(threadId);
          assert.deepEqual(
            projection.runs.map((run) => [run.status, run.freshContext, run.modelSelection]),
            [
              ["completed", undefined, CLAUDE_MODEL_SELECTION],
              ["completed", true, target],
              ["completed", undefined, target],
            ],
          );
          assert.equal((yield* Ref.get(capturedTurns)).length, 3);
          const beta = yield* turnFor("beta");
          assert.notInclude(beta.text, "Prompt alpha");
          assert.equal((yield* turnFor("gamma")).providerThreadId, beta.providerThreadId);
          assert.isUndefined(projection.thread.modelPick);
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live(
    "a fresh-session scheduled task queued behind a pinned agent's turn runs on the session's model and leaves the pick waiting",
    () =>
      Effect.gen(function* () {
        const key = "model-change-queued-scheduled";
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const { cwd, harness, turnFor } = yield* modelChangeHarness(key, {
          holdFirstTurn: started,
          releaseFirstTurn: release,
        });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheProjectThread(key, cwd, null, { clearOnModelChange: true });
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* Deferred.await(started);
          yield* worker.drain();
          yield* orchestrator.dispatch(pickModel(key, "opus", OPUS_SELECTION));
          yield* orchestrator.dispatch({
            ...plainMessage(key, "task", "scheduled"),
            freshContext: true,
          });
          yield* Deferred.succeed(release, undefined);
          yield* worker.drain();
          const afterTask = yield* waitForIdle(threadId);
          assert.deepEqual(afterTask.runs.at(-1)!.modelSelection, CLAUDE_MODEL_SELECTION);
          assert.deepEqual(afterTask.thread.modelSelection, CLAUDE_MODEL_SELECTION);
          assert.deepEqual(afterTask.thread.modelPick?.modelSelection, OPUS_SELECTION);

          yield* orchestrator.dispatch(plainMessage(key, "gamma"));
          yield* worker.drain();
          const projection = yield* waitForIdle(threadId);
          assert.deepEqual(projection.runs.at(-1)!.modelSelection, OPUS_SELECTION);
          assert.isTrue(projection.runs.at(-1)!.freshContext);
          assert.notEqual(
            (yield* turnFor("gamma")).providerThreadId,
            (yield* turnFor("task")).providerThreadId,
          );
          assert.isUndefined(projection.thread.modelPick);
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live(
    "a /compact sent with a waiting pick compacts the session on its own model and leaves the pick waiting",
    () =>
      Effect.gen(function* () {
        const key = "model-change-compact";
        const { cwd, harness } = yield* modelChangeHarness(key);
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheProjectThread(key, cwd, null, { clearOnModelChange: true });
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* worker.drain();
          yield* waitForThread(threadId, ({ runs }) => runs[0]?.status === "completed");
          yield* worker.drain();
          yield* orchestrator.dispatch(pickModel(key, "opus", OPUS_SELECTION));
          // Every client sends the composer's model, which is the pick.
          yield* orchestrator.dispatch({
            ...coldCacheMessage(key, "compact", "web"),
            text: "/compact",
            modelSelection: OPUS_SELECTION,
            dispatchMode: { type: "start_immediately" },
          });
          yield* worker.drain();
          const projection = yield* waitForIdle(threadId);
          assert.deepEqual(
            projection.runs.map((run) => [run.status, run.modelSelection]),
            [
              ["completed", CLAUDE_MODEL_SELECTION],
              ["completed", CLAUDE_MODEL_SELECTION],
            ],
          );
          assert.deepEqual(projection.thread.modelSelection, CLAUDE_MODEL_SELECTION);
          assert.deepEqual(projection.thread.modelPick?.modelSelection, OPUS_SELECTION);
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live(
    "lets the old session finish a wake it had already answered, then starts the picked model's session",
    () =>
      Effect.gen(function* () {
        const key = "model-change-buffered-wake";
        const { cwd, capturedTurns, harness, turnFor } = yield* modelChangeHarness(key);
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createColdCacheProjectThread(key, cwd, null, { clearOnModelChange: true });
          const service = yield* SessionRotationService.make.pipe(
            Effect.provide(ServerSettings.layerTest({ idleCompaction: "off" })),
          );
          yield* service.start();
          yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
          yield* worker.drain();
          yield* waitForIdle(threadId);
          yield* worker.drain();
          yield* orchestrator.dispatch(pickModel(key, "codex", CODEX_MODEL_SELECTION));
          const rotationEnded = yield* orchestrator.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "run.updated" &&
                event.payload.status === "completed" &&
                isSessionRotationMessage(event.payload.userMessageId),
            ),
            Stream.runHead,
            Effect.timeout("10 seconds"),
            Effect.forkScoped,
          );
          yield* orchestrator.dispatch({
            ...plainMessage(key, "wake", "wake"),
            creationSource: "provider",
          });
          yield* worker.drain();
          assert.isTrue(Option.isSome(yield* Fiber.join(rotationEnded)));
          const projection = yield* waitForIdle(threadId);
          assert.deepEqual(
            projection.runs.map((run) => [run.freshContext, run.modelSelection]),
            [
              [undefined, CLAUDE_MODEL_SELECTION],
              [undefined, CLAUDE_MODEL_SELECTION],
              [true, CODEX_MODEL_SELECTION],
            ],
          );
          assert.equal(
            (yield* turnFor("wake")).providerThreadId,
            (yield* turnFor("alpha")).providerThreadId,
          );
          const note = (yield* Ref.get(capturedTurns)).at(-1)!;
          assert.include(note.text, "T3 started a new session");
          assert.notInclude(note.text, "Prompt alpha");
          assert.isUndefined(projection.thread.modelPick);
        }).pipe(Effect.provide(harness), Effect.scoped);
      }),
  );

  it.live(
    "a rollback keeps a waiting pick, and one after it stays in the picked model's session",
    () =>
      Effect.gen(function* () {
        const key = "model-change-rollback";
        const { cwd, harness, turnFor } = yield* modelChangeHarness(key, { rollback: "truncates" });
        const threadId = ThreadId.make(`thread:${key}`);
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const send = (name: string) =>
            orchestrator.dispatch(plainMessage(key, name)).pipe(
              Effect.andThen(worker.drain()),
              Effect.andThen(waitForIdle(threadId)),
              Effect.tap(() => worker.drain()),
            );
          const rollBackTo = Effect.fn("ProviderSwitchTest.rollBackTo")(function* (name: string) {
            const { runs, checkpoints } = yield* orchestrator.getThreadProjection(threadId);
            const run = runs.find((row) => row.userMessageId === `message:${key}:${name}`)!;
            const checkpoint = checkpoints.find((row) => row.id === run.checkpointId)!;
            yield* orchestrator.dispatch({
              type: "checkpoint.rollback",
              commandId: CommandId.make(`command:${key}:rollback-${name}`),
              threadId,
              scopeId: checkpoint.scopeId,
              checkpointId: checkpoint.id,
            });
            yield* worker.drain();
            return yield* orchestrator.getThreadProjection(threadId);
          });
          yield* createColdCacheProjectThread(key, cwd, null, { clearOnModelChange: true });
          yield* send("alpha");
          yield* send("undone");
          yield* orchestrator.dispatch(pickModel(key, "codex", CODEX_MODEL_SELECTION));
          // The old session is still the thread's own, so it can take the rollback.
          const rewound = yield* rollBackTo("alpha");
          assert.equal(rewound.runs[1]!.status, "rolled_back");
          assert.deepEqual(rewound.thread.modelPick?.modelSelection, CODEX_MODEL_SELECTION);
          yield* send("beta");
          const beta = yield* turnFor("beta");
          assert.equal(beta.text, "Prompt beta");
          yield* send("gamma");
          assert.equal((yield* rollBackTo("beta")).runs.at(-1)!.status, "rolled_back");
          yield* send("resent");
          const resent = yield* turnFor("resent");
          assert.equal(resent.text, "Prompt resent");
          assert.deepEqual(resent.modelSelection, CODEX_MODEL_SELECTION);
          assert.equal(resent.providerThreadId, beta.providerThreadId);
        }).pipe(Effect.provide(harness));
      }),
  );

  it.live("Resume on another account sends the cut message again to the new session", () =>
    Effect.gen(function* () {
      const key = "model-change-resume";
      const { cwd, capturedTurns, harness } = yield* modelChangeHarness(key, {
        interruptedRunOrdinals: new Set([1]),
      });
      const threadId = ThreadId.make(`thread:${key}`);
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createColdCacheProjectThread(key, cwd, null, { clearOnModelChange: true });
        yield* orchestrator.dispatch(coldCacheMessage(key, "alpha", "web"));
        yield* worker.drain();
        const cut = (yield* waitForIdle(threadId)).runs[0]!;
        assert.equal(cut.status, "interrupted");
        yield* worker.drain();
        yield* orchestrator.dispatch(pickModel(key, "codex", CODEX_MODEL_SELECTION));
        yield* orchestrator.dispatch({
          ...plainMessage(key, "resume"),
          manualContinuationOfRunId: cut.id,
          text: "",
          dispatchMode: { type: "start_immediately" },
        });
        yield* worker.drain();
        const resumed = (yield* waitForIdle(threadId)).runs.at(-1)!;
        assert.deepEqual([resumed.status, resumed.freshContext], ["completed", true]);
        const turn = (yield* Ref.get(capturedTurns)).at(-1)!;
        assert.equal(turn.driver, CODEX_DRIVER);
        assert.equal(turn.text, "Prompt alpha");
      }).pipe(Effect.provide(harness));
    }),
  );
});
