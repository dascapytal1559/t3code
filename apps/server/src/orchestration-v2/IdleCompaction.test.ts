import { describe, expect, it } from "@effect/vitest";
import {
  CheckpointId,
  DEFAULT_SERVER_SETTINGS,
  EventId,
  MessageId,
  type OrchestrationV2ThreadProjection,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { NEW_SESSION_COLD_MIN_TOKENS } from "@t3tools/shared/agentContextPolicy";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";

import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as IdleCompactionService from "./IdleCompactionService.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";

import { coldClearRule } from "./ColdClear.ts";
import { idleCompactionWindow, type IdleCompactionRecords } from "./IdleCompaction.ts";
import { sessionRotationDue, startsFreshSession } from "./SessionRotation.ts";
import * as SessionRotationService from "./SessionRotationService.ts";

const NOW_MS = Date.parse("2026-10-19T12:00:00.000Z");
const MINUTE_MS = 60_000;
const at = (offset = 0) => DateTime.makeUnsafe(NOW_MS + offset);
const threadId = ThreadId.make("idle-thread");
const runId = RunId.make("run-1");
const instanceId = ProviderInstanceId.make("claudeAgent");
const providerThreadId = ProviderThreadId.make("provider-thread");
const modelSelection = { instanceId, model: "claude-opus-5-5" };
const noScheduledTasks = Layer.mock(ScheduledTaskService.ScheduledTaskService)({
  findSettled: () => Effect.succeed(null),
});

function records(
  usage: { readonly usedTokens?: number; readonly cacheExpiresInMs?: number } = {},
): { -readonly [Key in keyof IdleCompactionRecords]: IdleCompactionRecords[Key] } {
  const messageId = MessageId.make("message-1");
  const nodeId = NodeId.make("root-node");
  return {
    thread: {
      id: threadId,
      projectId: ProjectId.make("project"),
      title: "Idle thread",
      createdBy: "user",
      creationSource: "web",
      providerInstanceId: instanceId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: providerThreadId,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: at(-MINUTE_MS),
      updatedAt: at(),
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: at(),
      deletedAt: null,
    },
    runs: [
      {
        id: runId,
        threadId,
        ordinal: 1,
        providerInstanceId: instanceId,
        modelSelection,
        providerThreadId,
        userMessageId: messageId,
        rootNodeId: nodeId,
        activeAttemptId: null,
        status: "completed",
        requestedAt: at(-MINUTE_MS),
        startedAt: at(-MINUTE_MS),
        completedAt: at(),
        checkpointId: null,
        contextHandoffId: null,
      },
    ],
    messages: [
      {
        id: messageId,
        threadId,
        runId,
        nodeId,
        role: "user",
        text: "Explain this code",
        attachments: [],
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: at(-MINUTE_MS),
        updatedAt: at(-MINUTE_MS),
      },
    ],
    providerThreads: [
      {
        id: providerThreadId,
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: instanceId,
        providerSessionId: null,
        appThreadId: threadId,
        ownerNodeId: nodeId,
        nativeThreadRef: null,
        nativeConversationHeadRef: null,
        status: "idle",
        firstRunOrdinal: 1,
        lastRunOrdinal: 1,
        handoffIds: [],
        forkedFrom: null,
        pendingBackgroundTasks: [],
        createdAt: at(-MINUTE_MS),
        updatedAt: at(),
      },
    ],
    providerTurns: [
      {
        id: ProviderTurnId.make("provider-turn-1"),
        providerThreadId,
        nodeId,
        runAttemptId: null,
        nativeTurnRef: null,
        ordinal: 1,
        status: "completed",
        startedAt: at(-MINUTE_MS),
        completedAt: at(),
        tokenUsage: {
          usedTokens: usage.usedTokens ?? 250_000,
          ...(usage.cacheExpiresInMs === undefined
            ? {}
            : { promptCacheExpiresAt: DateTime.formatIso(at(usage.cacheExpiresInMs)) }),
          updatedAt: DateTime.formatIso(at()),
        },
      },
    ],
    runtimeRequests: [],
    turnItems: [],
    contextTransfers: [],
  };
}

describe("idleCompactionWindow", () => {
  it("skips small contexts, unknown expiry, other providers, switched threads, compactions, and side chats", () => {
    const cache = { cacheExpiresInMs: 60 * MINUTE_MS };
    expect(idleCompactionWindow(records({ ...cache, usedTokens: 199_999 }), NOW_MS)).toBeNull();
    expect(idleCompactionWindow(records(), NOW_MS)).toBeNull();
    const codex = records(cache);
    codex.providerThreads = [
      { ...codex.providerThreads[0]!, driver: ProviderDriverKind.make("codex") },
    ];
    expect(idleCompactionWindow(codex, NOW_MS)).toBeNull();
    const switched = records(cache);
    switched.thread = { ...switched.thread, providerInstanceId: ProviderInstanceId.make("codex") };
    expect(idleCompactionWindow(switched, NOW_MS)).toBeNull();
    const compacted = records(cache);
    compacted.messages = [{ ...compacted.messages[0]!, text: "/compact" }];
    expect(idleCompactionWindow(compacted, NOW_MS)).toBeNull();
    const steered = records(cache);
    steered.runs = [
      ...steered.runs,
      {
        ...steered.runs[0]!,
        id: RunId.make("run-2"),
        ordinal: 2,
        userMessageId: MessageId.make("message-2"),
        status: "cancelled",
        startedAt: null,
      },
    ];
    expect(idleCompactionWindow(steered, NOW_MS)?.runId).toBe(runId);
    // A turn Claude itself reported as cancelled did run, so it stays the latest.
    steered.runs = steered.runs.map((run) => ({ ...run, startedAt: at(-MINUTE_MS) }));
    expect(idleCompactionWindow(steered, NOW_MS)).toBeNull();
    const archived = records(cache);
    archived.thread = { ...archived.thread, archivedAt: at() };
    expect(idleCompactionWindow(archived, NOW_MS)).toBeNull();
    const sideChat = records(cache);
    expect(idleCompactionWindow(sideChat, NOW_MS)).not.toBeNull();
    sideChat.thread = {
      ...sideChat.thread,
      lineage: { ...sideChat.thread.lineage, relationshipToParent: "fork", sideChat: true },
    };
    expect(idleCompactionWindow(sideChat, NOW_MS)).toBeNull();
  });
});

describe("sessionRotationDue", () => {
  const contextFull = { modelChange: false, contextFull: true, coldRule: undefined } as const;
  // Claude's window is 400k, so it compacts at 367k and a new session starts past 337k.
  const full = (usedTokens: number, autoCompactThreshold?: number) => {
    const data = records({ usedTokens });
    data.providerTurns = data.providerTurns.map((turn) => ({
      ...turn,
      tokenUsage: {
        ...turn.tokenUsage!,
        maxTokens: 400_000,
        ...(autoCompactThreshold === undefined ? {} : { autoCompactThreshold }),
      },
    }));
    return data;
  };

  it("starts a new session at a turn's end past the threshold, below Claude's auto-compact", () => {
    expect(sessionRotationDue(full(336_999), NOW_MS, contextFull)).toBeNull();
    expect(sessionRotationDue(full(337_000), NOW_MS, contextFull)).toEqual({
      runId,
      reason: "context_full",
    });
    // A set auto-compact window moves the threshold with it.
    expect(sessionRotationDue(full(240_000, 267_000), NOW_MS, contextFull)?.reason).toBe(
      "context_full",
    );
    expect(sessionRotationDue(full(400_000), NOW_MS, { ...contextFull, contextFull: false })).toBe(
      null,
    );
  });

  it("waits for the same idle state as idle compaction", () => {
    const pendingQuestion = full(350_000);
    pendingQuestion.runtimeRequests = [
      { status: "pending" } as unknown as IdleCompactionRecords["runtimeRequests"][number],
    ];
    expect(sessionRotationDue(pendingQuestion, NOW_MS, contextFull)).toBeNull();
    const mergeBack = full(350_000);
    mergeBack.contextTransfers = [
      {
        type: "merge_back",
        targetThreadId: threadId,
        status: "pending",
      } as unknown as IdleCompactionRecords["contextTransfers"][number],
    ];
    expect(sessionRotationDue(mergeBack, NOW_MS, contextFull)).toBeNull();
    const running = full(350_000);
    running.runs = running.runs.map((run) => ({ ...run, status: "running", completedAt: null }));
    expect(sessionRotationDue(running, NOW_MS, contextFull)).toBeNull();
    const background = full(350_000);
    background.turnItems = [
      {
        id: TurnItemId.make("background-agent"),
        threadId,
        runId,
        nodeId: NodeId.make("background-node"),
        providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "running",
        title: "Research",
        startedAt: at(-MINUTE_MS),
        completedAt: null,
        updatedAt: at(-MINUTE_MS),
        type: "subagent",
        subagentId: NodeId.make("background-node"),
        origin: "provider_native",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: instanceId,
        childThreadId: null,
        prompt: "Research",
        result: null,
      },
    ];
    expect(sessionRotationDue(background, NOW_MS, contextFull)).toBeNull();
    const settled = full(350_000);
    settled.thread = { ...settled.thread, settledAt: at() };
    expect(sessionRotationDue(settled, NOW_MS, contextFull)).toBeNull();
  });

  it("never rotates its own new-session note, so one idle spell rotates once", () => {
    const rotated = full(350_000);
    const noteId = MessageId.make("message:session-rotation:server:session-rotation:x");
    rotated.runs = rotated.runs.map((run) => ({ ...run, userMessageId: noteId }));
    rotated.messages = rotated.messages.map((message) => ({ ...message, id: noteId }));
    expect(sessionRotationDue(rotated, NOW_MS, contextFull)).toBeNull();
  });

  it.each([
    ["the cache expires", { kind: "cache" }, 30],
    ["the thread has been quiet", { kind: "quiet", minutes: 10 }, 10],
  ] as const)("starts a new session once %s, from 130k used", (_name, coldRule, minutes) => {
    const cold = (usedTokens: number) => {
      const data = records({ usedTokens, cacheExpiresInMs: 30 * MINUTE_MS });
      data.providerThreads = data.providerThreads.map((thread) => ({
        ...thread,
        nativeThreadRef: {
          driver: ProviderDriverKind.make("claudeAgent"),
          nativeId: "session-1",
          strength: "strong" as const,
        },
      }));
      return data;
    };
    const rule = { modelChange: false, contextFull: true, coldRule };
    const due = { runId, reason: "cold", atMs: NOW_MS + minutes * MINUTE_MS };
    expect(sessionRotationDue(cold(50_000), NOW_MS, rule)).toBeNull();
    expect(sessionRotationDue(cold(NEW_SESSION_COLD_MIN_TOKENS - 1), NOW_MS, rule)).toBeNull();
    expect(sessionRotationDue(cold(NEW_SESSION_COLD_MIN_TOKENS), NOW_MS, rule)).toEqual(due);
    expect(sessionRotationDue(cold(250_000), NOW_MS, rule)).toEqual(due);
  });
});

describe("SessionRotationService", () => {
  it.effect.each([
    {
      name: "FirstMate past the threshold",
      coordinator: true,
      clear: true,
      used: 340_000,
      rotates: true,
    },
    { name: "Albert past the threshold", pinned: true, clear: true, used: 340_000, rotates: true },
    { name: "below the threshold", coordinator: true, clear: true, used: 300_000, rotates: false },
    {
      name: "a project that compacts",
      coordinator: true,
      clear: false,
      used: 340_000,
      rotates: false,
    },
    { name: "an unpinned thread", clear: true, used: 340_000, rotates: false },
    {
      name: "a session compacted since its last usage",
      coordinator: true,
      clear: true,
      used: 340_000,
      compacted: true,
      rotates: false,
    },
    {
      name: "a compacted session whose model pick is waiting",
      coordinator: true,
      clear: true,
      used: 340_000,
      compacted: true,
      picked: true,
      rotates: true,
    },
  ] as const)("starts a pinned agent's new session at a turn's end: $name", (test) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const base = records({ usedTokens: test.used });
      const data: OrchestrationV2ThreadProjection = {
        ...base,
        thread: {
          ...base.thread,
          ...("coordinator" in test ? { coordinator: true } : {}),
          ...("pinned" in test ? { pinnedAt: at() } : {}),
          ...("picked" in test
            ? {
                modelPick: {
                  modelSelection: { ...base.thread.modelSelection, model: "another-model" },
                  pickedAt: DateTime.formatIso(at(-60 * MINUTE_MS)),
                },
              }
            : {}),
        },
        providerTurns: base.providerTurns.map((turn) => ({
          ...turn,
          tokenUsage: { ...turn.tokenUsage!, maxTokens: 400_000, autoCompactThreshold: 367_000 },
        })),
        turnItems:
          "compacted" in test
            ? [
                {
                  id: TurnItemId.make("compacted"),
                  threadId,
                  runId,
                  nodeId: NodeId.make("compaction-node"),
                  providerThreadId,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 1,
                  status: "completed",
                  title: "Context compacted",
                  startedAt: at(1),
                  completedAt: at(1),
                  updatedAt: at(1),
                  type: "compaction",
                  driver: ProviderDriverKind.make("claudeAgent"),
                },
              ]
            : [],
        attempts: [],
        nodes: [],
        subagents: [],
        providerSessions: [],
        plans: [],
        checkpointScopes: [],
        checkpoints: [],
        contextHandoffs: [],
        visibleTurnItems: [],
        updatedAt: at(),
      };
      const dispatched: Array<unknown> = [];
      const done = yield* Deferred.make<void>();
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (...args) => {
            end(...args);
            if (span.name === "SessionRotationService.rotateWhenDue")
              Deferred.doneUnsafe(done, Effect.void);
          };
          return span;
        },
      });
      const dependencies = Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({
          streamDomainEvents: Stream.make({
            id: EventId.make("rotation-completed"),
            type: "run.updated",
            threadId,
            runId,
            occurredAt: at(),
            payload: data.runs[0]!,
          }),
          dispatch: (command) =>
            Effect.sync(() => {
              dispatched.push(command);
              return { sequence: 1, storedEvents: [] };
            }),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThread: () => Effect.succeed(data.thread),
          getThreadRecords: () => Effect.succeed(data),
          getShellSnapshot: () => Effect.die("no shell in this test"),
        }),
        projectStore(undefined, false, {
          clearBeforeAutoCompact: test.clear,
          clearOnModelChange: "picked" in test,
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, idleCompaction: "off" }),
        }),
      );
      yield* Effect.gen(function* () {
        const service = yield* SessionRotationService.make;
        yield* service.start();
        yield* Deferred.await(done);
      }).pipe(Effect.provide(dependencies), Effect.withTracer(tracer));
      expect(dispatched).toEqual(
        test.rotates
          ? [
              {
                type: "thread.session.rotate",
                commandId: `server:session-rotation:${threadId}:${runId}`,
                threadId,
                whenIdleAfterRunId: runId,
              },
            ]
          : [],
      );
    }),
  );
});

const projectStore = (
  idleCompaction: ProjectStore.ProjectRow["idleCompaction"],
  unreadable = false,
  extra: Partial<ProjectStore.ProjectRow> = {},
) =>
  Layer.mock(ProjectStore.ProjectStoreV2)({
    get: () =>
      unreadable
        ? Effect.fail(new ProjectStore.ProjectStoreV2Error({ operation: "get", cause: "gone" }))
        : Effect.succeedSome({
            projectId: ProjectId.make("project"),
            title: "Project",
            hasCustomTitle: false,
            workspaceRoot: "/project",
            defaultModelSelection: null,
            defaultThreadEnvMode: null,
            autoPull: false,
            clearAfterQuiet: null,
            ...(idleCompaction === undefined ? {} : { idleCompaction }),
            faviconPath: null,
            projectIcon: null,
            scripts: [],
            trackedFolders: [],
            pinnedAt: null,
            archivedAt: null,
            createdAt: DateTime.formatIso(at()),
            updatedAt: DateTime.formatIso(at()),
            deletedAt: null,
            ...extra,
          }),
  });

describe("IdleCompactionService", () => {
  it.effect.each([
    { mode: "onReturn", reads: 0 },
    { mode: "beforeCacheExpires", reads: 1 },
    { mode: "beforeCacheExpires", override: "off", reads: 0 },
    { mode: "beforeCacheExpires", projectDisabled: true, reads: 0 },
    { mode: "beforeCacheExpires", driver: "codex", instance: "codex", reads: 0 },
    { mode: "beforeCacheExpires", unconfigured: true, reads: 1 },
    // The project's own mode wins over the instance and the environment; "default" defers.
    { mode: "off", project: "beforeCacheExpires", reads: 1 },
    { mode: "off", override: "onReturn", project: "beforeCacheExpires", reads: 1 },
    { mode: "beforeCacheExpires", project: "off", reads: 0 },
    { mode: "onReturn", override: "beforeCacheExpires", project: "onReturn", reads: 0 },
    { mode: "off", override: "beforeCacheExpires", project: "default", reads: 1 },
    // A project the store can't read skips the compaction rather than inherit a lower level.
    { mode: "beforeCacheExpires", projectUnreadable: true, reads: 0 },
    {
      mode: "beforeCacheExpires",
      project: "beforeCacheExpires",
      driver: "codex",
      instance: "codex",
      reads: 0,
    },
    // FirstMate's main thread compacts with idle compaction off everywhere, unless its project
    // picks a mode; a secondmate follows the settings like any other thread.
    { mode: "off", override: "off", coordinator: "main", reads: 1 },
    { mode: "off", coordinator: "main", project: "default", reads: 1 },
    { mode: "beforeCacheExpires", coordinator: "main", project: "off", reads: 0 },
    { mode: "off", coordinator: "secondmate", reads: 0 },
    { mode: "off", coordinator: "main", driver: "codex", instance: "codex", reads: 0 },
    { mode: "off", coordinator: "main", enabled: false, reads: 0 },
  ] as const)(
    "loads history only for eligible idle compaction: $mode/$override/$project/$enabled/$projectDisabled/$instance/$unconfigured/$coordinator",
    (scenario) => {
      const test = {
        override: "default",
        project: undefined,
        projectUnreadable: false,
        enabled: true,
        projectDisabled: false,
        ...scenario,
      } as const;
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const selectedInstance = ProviderInstanceId.make(
          "instance" in test ? test.instance : "claudeAgent",
        );
        const driver = ProviderDriverKind.make("driver" in test ? test.driver : "claudeAgent");
        const base = records({ cacheExpiresInMs: 2 * MINUTE_MS });
        const data: OrchestrationV2ThreadProjection = {
          ...base,
          thread: {
            ...base.thread,
            providerInstanceId: selectedInstance,
            modelSelection: { ...base.thread.modelSelection, instanceId: selectedInstance },
            ...("coordinator" in test ? { coordinator: true } : {}),
            ...("coordinator" in test && test.coordinator === "secondmate"
              ? { crewOf: ThreadId.make("firstmate") }
              : {}),
          },
          runs: base.runs.map((run) => ({
            ...run,
            providerInstanceId: selectedInstance,
            modelSelection: { ...run.modelSelection, instanceId: selectedInstance },
          })),
          providerThreads: base.providerThreads.map((thread) => ({
            ...thread,
            driver,
            providerInstanceId: selectedInstance,
          })),
          attempts: [],
          nodes: [],
          subagents: [],
          providerSessions: [],
          plans: [],
          checkpointScopes: [],
          checkpoints: [],
          contextHandoffs: [],
          visibleTurnItems: [],
          updatedAt: at(),
        };
        let historyReads = 0;
        let dispatches = 0;
        const done = yield* Deferred.make<void>();
        const tracer = Tracer.make({
          span(options) {
            const span = new Tracer.NativeSpan(options);
            const end = span.end.bind(span);
            span.end = (...args) => {
              end(...args);
              if (span.name === "IdleCompactionService.compactWhenDue")
                Deferred.doneUnsafe(done, Effect.void);
            };
            return span;
          },
        });
        const dependencies = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.make({
              id: EventId.make("idle-completed"),
              type: "run.updated",
              threadId,
              runId,
              occurredAt: at(),
              payload: data.runs[0]!,
            }),
            dispatch: () =>
              Effect.sync(() => {
                dispatches++;
                return { sequence: 1, storedEvents: [] };
              }),
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThread: () => Effect.succeed(data.thread),
            getThreadRecords: () =>
              Effect.sync(() => {
                historyReads++;
                return data;
              }),
            getMessagesById: () => Effect.succeed(new Map()),
          }),
          projectStore(test.project, test.projectUnreadable),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              ...DEFAULT_SERVER_SETTINGS,
              idleCompaction: test.mode,
              providerInstances:
                "unconfigured" in test
                  ? {}
                  : {
                      [selectedInstance]: {
                        driver,
                        enabled: test.enabled,
                        config: { idleCompaction: test.override },
                      },
                    },
              projectSettingsOverrides: test.projectDisabled
                ? {
                    [data.thread.projectId]: {
                      providerInstances: { [selectedInstance]: { enabled: false } },
                    },
                  }
                : {},
            }),
          }),
          noScheduledTasks,
        );
        yield* Effect.gen(function* () {
          const service = yield* IdleCompactionService.make;
          yield* service.start();
          yield* Deferred.await(done);
        }).pipe(Effect.provide(dependencies), Effect.withTracer(tracer));
        expect(historyReads).toBe(test.reads);
        expect(dispatches).toBe(test.reads);
      });
    },
  );

  it.effect("keeps the latest run's compaction when an earlier run reports completed again", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const base = records({ cacheExpiresInMs: 10 * MINUTE_MS });
      const laterRunId = RunId.make("run-2");
      const laterMessageId = MessageId.make("message-2");
      const earlierRun = base.runs[0]!;
      const laterRun = {
        ...earlierRun,
        id: laterRunId,
        ordinal: 2,
        userMessageId: laterMessageId,
      };
      const cancelledRun = {
        ...earlierRun,
        id: RunId.make("run-3"),
        ordinal: 3,
        userMessageId: MessageId.make("message-3"),
        status: "cancelled" as const,
        startedAt: null,
      };
      const data: OrchestrationV2ThreadProjection = {
        ...base,
        runs: [earlierRun, laterRun, cancelledRun],
        messages: [
          ...base.messages,
          { ...base.messages[0]!, id: laterMessageId, runId: laterRunId, text: "Keep going" },
        ],
        providerThreads: [{ ...base.providerThreads[0]!, lastRunOrdinal: 2 }],
        attempts: [],
        nodes: [],
        subagents: [],
        providerSessions: [],
        plans: [],
        checkpointScopes: [],
        checkpoints: [],
        contextHandoffs: [],
        visibleTurnItems: [],
        updatedAt: at(),
      };
      const completed = (run: typeof earlierRun) => ({
        id: EventId.make(`completed-${run.id}`),
        type: "run.updated" as const,
        threadId,
        runId: run.id,
        occurredAt: at(),
        payload: run,
      });
      const dispatched: Array<string> = [];
      const streamDone = yield* Deferred.make<void>();
      const dependencies = Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({
          // A delegated completion on the earlier run lands after the later run completed.
          streamDomainEvents: Stream.make(completed(laterRun), completed(earlierRun)).pipe(
            Stream.ensuring(Deferred.succeed(streamDone, undefined)),
          ),
          dispatch: (command) =>
            Effect.sync(() => {
              dispatched.push(command.commandId);
              return { sequence: 1, storedEvents: [] };
            }),
        }),
        projectStore(undefined),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThread: () => Effect.succeed(data.thread),
          getThreadRecords: (_threadId, _keys, options) =>
            Effect.succeed({
              ...data,
              messages: data.messages.filter(
                (message) =>
                  options?.messageRunIds === undefined ||
                  (message.runId !== null && options.messageRunIds.includes(message.runId)),
              ),
            }),
          getMessagesById: () => Effect.succeed(new Map()),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed({
            ...DEFAULT_SERVER_SETTINGS,
            idleCompaction: "beforeCacheExpires",
          }),
        }),
        noScheduledTasks,
      );
      yield* Effect.gen(function* () {
        const service = yield* IdleCompactionService.make;
        yield* service.start();
        yield* Deferred.await(streamDone);
        yield* TestClock.adjust(9 * MINUTE_MS);
      }).pipe(Effect.provide(dependencies));
      expect(dispatched).toEqual(["server:idle-compact:idle-thread:run-2"]);
    }),
  );

  it.effect.each([
    { label: "after the cache expires", nextRunInMs: 2 * 60 * MINUTE_MS, dispatches: 1 },
    { label: "while the cache is warm", nextRunInMs: 30 * MINUTE_MS, dispatches: 0 },
    {
      label: "after expiry, but its checkpoint is still capturing",
      nextRunInMs: 2 * 60 * MINUTE_MS,
      capturing: true,
      dispatches: 0,
    },
    {
      label: "after expiry, and its capture committed before the effect settled",
      nextRunInMs: 2 * 60 * MINUTE_MS,
      capturing: true,
      captured: true,
      dispatches: 1,
    },
    {
      label: "in a fresh session",
      nextRunInMs: 2 * 60 * MINUTE_MS,
      threadMode: "fresh_session",
      dispatches: 0,
    },
  ] as const)("compacts a scheduled run at once when its next run is $label", (test) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const taskId = ScheduledTaskId.make("task-1");
      const base = records({ cacheExpiresInMs: 60 * MINUTE_MS });
      const data: OrchestrationV2ThreadProjection = {
        ...base,
        runs: base.runs.map((run) =>
          "captured" in test ? { ...run, checkpointId: CheckpointId.make("checkpoint-1") } : run,
        ),
        messages: [{ ...base.messages[0]!, scheduledTaskId: taskId }],
        attempts: [],
        nodes: [],
        subagents: [],
        providerSessions: [],
        plans: [],
        checkpointScopes: [],
        checkpoints: [],
        contextHandoffs: [],
        visibleTurnItems: [],
        updatedAt: at(),
      };
      let dispatches = 0;
      const done = yield* Deferred.make<void>();
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (...args) => {
            end(...args);
            if (span.name === "IdleCompactionService.compactWhenDue")
              Deferred.doneUnsafe(done, Effect.void);
          };
          return span;
        },
      });
      const dependencies = Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({
          streamDomainEvents: Stream.make({
            id: EventId.make("scheduled-completed"),
            type: "run.updated",
            threadId,
            runId,
            occurredAt: at(),
            payload: data.runs[0]!,
          }),
          dispatch: () =>
            Effect.sync(() => {
              dispatches++;
              return { sequence: 1, storedEvents: [] };
            }),
          hasUnsettledCheckpointCapture: () => Effect.succeed("capturing" in test),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThread: () => Effect.succeed(data.thread),
          getThreadRecords: () => Effect.succeed(data),
          getMessagesById: () =>
            Effect.succeed(new Map(data.messages.map((message) => [message.id, message]))),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, idleCompaction: "onReturn" }),
        }),
        projectStore(undefined),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({
          findSettled: () =>
            Effect.succeed({
              id: taskId,
              title: "Daily check",
              prompt: "Check the build",
              enabled: true,
              schedule: { type: "interval", everyMs: test.nextRunInMs },
              projectId: data.thread.projectId,
              threadId,
              threadMode: "threadMode" in test ? test.threadMode : "continue",
              workspaceStrategy: { type: "root" },
              modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              createdBy: "user",
              creationSource: "web",
              createdAt: DateTime.formatIso(at(-MINUTE_MS)),
              updatedAt: DateTime.formatIso(at()),
              lastRunAt: DateTime.formatIso(at(-MINUTE_MS)),
              nextRunAt: DateTime.formatIso(at(test.nextRunInMs)),
              lastRunStatus: "succeeded",
              lastRunError: null,
              runCount: 1,
            }),
        }),
      );
      yield* Effect.gen(function* () {
        const service = yield* IdleCompactionService.make;
        yield* service.start();
        yield* Deferred.await(done);
      }).pipe(Effect.provide(dependencies), Effect.withTracer(tracer));
      expect(dispatches).toBe(test.dispatches);
    }),
  );
});

// Albert: a project set to compact before the cache expires, with no fresh session after quiet,
// on an environment and instance where idle compaction is off.
describe("a project that compacts before the cache expires", () => {
  const compacted = (cacheExpiresInMs: number) => {
    const base = records({ cacheExpiresInMs });
    const compactRunId = RunId.make("run-compact");
    const compactMessageId = MessageId.make("idle-compact");
    return {
      ...base,
      runs: [
        ...base.runs,
        { ...base.runs[0]!, id: compactRunId, ordinal: 2, userMessageId: compactMessageId },
      ],
      messages: [
        ...base.messages,
        { ...base.messages[0]!, id: compactMessageId, runId: compactRunId, text: "/compact" },
      ],
    };
  };
  const providerThread = {
    ...records().providerThreads[0]!,
    nativeThreadRef: {
      driver: ProviderDriverKind.make("claudeAgent"),
      nativeId: "session-1",
      strength: "strong" as const,
    },
  };
  const nextMessage = {
    text: "Good morning",
    attachments: [],
    createdBy: "user" as const,
    creationSource: "web" as const,
    modelSelection: records().thread.modelSelection,
  };

  it("keeps the compacted session for the next message once the cache has gone cold", () => {
    const after = compacted(-MINUTE_MS);
    // One idle spell compacts once.
    expect(idleCompactionWindow(compacted(10 * MINUTE_MS), NOW_MS)).toBeNull();
    const rule = coldClearRule(after.thread, { clearAfterQuiet: null });
    expect(rule).toBeUndefined();
    expect(
      startsFreshSession(after, providerThread, nextMessage, {
        nowMs: NOW_MS,
        rule: { modelChange: false, contextFull: false, coldRule: rule },
      }),
    ).toBeNull();
  });

  it("still starts fresh when the project also clears on cache expiry and the compacted cache expires", () => {
    const after = compacted(-MINUTE_MS);
    const rule = coldClearRule(after.thread, { clearAfterQuiet: "cache" });
    expect(
      startsFreshSession(after, providerThread, nextMessage, {
        nowMs: NOW_MS,
        rule: { modelChange: false, contextFull: false, coldRule: rule },
      }),
    ).toBe("cold");
    // While the compacted session's cache is warm, the next message continues it.
    const warm = compacted(10 * MINUTE_MS);
    expect(
      startsFreshSession(warm, providerThread, nextMessage, {
        nowMs: NOW_MS,
        rule: { modelChange: false, contextFull: false, coldRule: rule },
      }),
    ).toBeNull();
  });
});
