import { assert, it } from "@effect/vitest";
import {
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadProjection,
  type RestartRequest,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSettings from "../serverSettings.ts";
import * as UsageOrigins from "../usage/UsageOrigins.ts";
import { notifyCoordinators } from "./CoordinatorRestartNote.ts";
import { continueRestartedRun } from "./RestartContinuation.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

// Fork tests of a resumed turn's cause, usage origin and a pinned coordinator's restart note.
// They need a cut turn's exact causes and Usage bindings, and the order of the server-start note
// pass against each continuation, which a story's real runtime cannot pin down.

const threadId = ThreadId.make("thread:restart");
const runId = RunId.make("run:restart");
const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const providerThreadId = ProviderThreadId.make("provider-thread:restart");
const sessionId = ProviderSessionId.make("session:restart");
const attemptId = RunAttemptId.make("attempt:restart");
const now = DateTime.makeUnsafe("2026-10-03T12:00:00.000Z");

function makeProjection() {
  return {
    thread: {
      id: threadId,
      projectId: ProjectId.make("restart-project"),
      providerInstanceId: instanceId,
      archivedAt: null,
      deletedAt: null,
      lineage: { parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
    },
    runs: [
      {
        id: runId,
        ordinal: 1,
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "gpt-6" },
        providerThreadId,
        activeAttemptId: attemptId,
        status: "running",
        requestedAt: now,
        completedAt: null,
      },
    ],
    providerThreads: [
      {
        id: providerThreadId,
        appThreadId: threadId,
        ownerNodeId: null,
        driver,
        providerInstanceId: instanceId,
        providerSessionId: sessionId,
        nativeThreadRef: { driver, nativeId: "native-thread", strength: "strong" },
        status: "active",
      },
    ],
    providerSessions: [
      { id: sessionId, driver, providerInstanceId: instanceId, status: "running" },
    ],
    providerTurns: [
      {
        id: ProviderTurnId.make("turn:restart"),
        providerThreadId,
        runAttemptId: attemptId,
        status: "running",
      },
    ],
    runtimeRequests: [],
    attempts: [],
    nodes: [],
    subagents: [],
    messages: [],
    turnItems: [],
  } as unknown as OrchestrationV2ThreadProjection;
}

const continuationDispatches = (
  projection: OrchestrationV2ThreadProjection,
  sourceRunId: RunId = runId,
  restartedFor: RestartRequest | null = null,
  // Where Usage says the cut turn counted; absent, the runtime has no Usage.
  cutTurn?: UsageOrigins.BoundOrigin | null,
) =>
  Effect.gen(function* () {
    const dispatches: Array<Extract<OrchestrationV2Command, { type: "message.dispatch" }>> = [];
    yield* continueRestartedRun({ threadId, sourceRunId }).pipe(
      cutTurn === undefined
        ? (effect) => effect
        : Effect.provide(
            Layer.mock(UsageOrigins.UsageOrigins)({ originAt: () => Effect.succeed(cutTurn) }),
          ),
      Effect.provide(
        Layer.merge(
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: () => Effect.succeed(projection),
            recoverDelegatedTask: () => Effect.void,
            restartedFor: Effect.succeed(restartedFor),
            noteUnresumedRestartCut: () => Effect.void,
            dispatch: (command) => {
              if (command.type === "message.dispatch") dispatches.push(command);
              return Effect.succeed({} as never);
            },
          }),
          ServerSettings.layerTest({ continueThreadsAfterServerUpdate: true }),
        ),
      ),
    );
    return dispatches;
  });

const cutMidTurn = (extra: Record<string, unknown> = {}) => {
  const base = makeProjection();
  return {
    ...base,
    runs: [
      {
        ...base.runs[0]!,
        status: "cancelled",
        completedAt: now,
        userMessageId: MessageId.make("message:user"),
        ...extra,
      },
    ],
    providerTurns: [{ ...base.providerTurns[0]!, status: "cancelled" }],
  } as unknown as OrchestrationV2ThreadProjection;
};

it.effect.each([
  ["the prompt a person typed", { createdBy: "user" }, {}, "typed"],
  ["the cut prompt's own cause", { createdBy: "agent", causedBy: "own" }, {}, "own"],
  ["what the restart was for", { createdBy: "agent" }, {}, "restart"],
  [
    "its thread's cause, which needs no stamp",
    { createdBy: "agent" },
    { causedBy: "thread" },
    null,
  ],
] as const)("a resumed turn counts to %s", ([, message, thread, expected]) =>
  Effect.gen(function* () {
    const cause = (name: string) => ({
      threadId: ThreadId.make("thread:lead"),
      messageId: MessageId.make(`message:${name}`),
    });
    const cut = cutMidTurn();
    const projection = {
      ...cut,
      thread: {
        ...cut.thread,
        ...("causedBy" in thread ? { causedBy: cause(thread.causedBy) } : {}),
      },
      messages: [
        {
          id: MessageId.make("message:user"),
          threadId,
          role: "user",
          text: "build the feature",
          attachments: [],
          createdBy: message.createdBy,
          ...("causedBy" in message ? { causedBy: cause(message.causedBy) } : {}),
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    const restartedFor = {
      reason: "install build split",
      requestedBy: "FirstMate",
      requestedAt: "2026-10-03T11:59:00.000Z",
      causedBy: cause("restart"),
    } satisfies RestartRequest;
    const [command] = yield* continuationDispatches(projection, runId, restartedFor);
    assert.deepEqual(
      command!.causedBy,
      expected === null
        ? undefined
        : expected === "typed"
          ? { threadId, runId, messageId: MessageId.make("message:user") }
          : cause(expected),
    );
    // A restart nobody asked for leaves an uncaused turn without one.
    if (expected === "restart") {
      const [unrequested] = yield* continuationDispatches(projection, runId, null);
      assert.isUndefined(unrequested!.causedBy);
    }
  }),
);

it.effect.each([
  ["where the cut turn counted", "phone inherited", {}, "phone inherited"],
  ["its own claim, not the restart's work", "phone journal", {}, "phone journal"],
  ["the restart's work, when it only counted as upkeep", "computer upkeep", {}, "phone inherited"],
  [
    "upkeep still, in a thread with an origin of its own",
    "computer upkeep",
    { usageOrigin: { origin: "computer", basis: "stamp", reason: "inherited" } },
    "computer upkeep",
  ],
  [
    "the restart's work, when the cut turn counted to no device",
    "unknown noCause",
    {},
    "phone inherited",
  ],
  ["nothing, naming its causes, in a runtime without Usage", null, {}, null],
] as const)("a resumed turn is bound by value to %s", ([, cut, thread, expected]) =>
  Effect.gen(function* () {
    const base = cutMidTurn();
    const projection = {
      ...base,
      thread: { ...base.thread, ...thread },
      messages: [
        {
          id: MessageId.make("message:user"),
          threadId,
          role: "user",
          text: "build the feature",
          attachments: [],
          createdBy: "user",
        },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    const restartedFor = {
      reason: "install build split",
      requestedBy: "FirstMate",
      requestedAt: "2026-10-03T11:59:00.000Z",
      usageOrigin: { origin: "phone", basis: "stamp", reason: "inherited" },
    } satisfies RestartRequest;
    const [origin, reason] = cut?.split(" ") ?? [];
    const [command] = yield* continuationDispatches(
      projection,
      runId,
      restartedFor,
      cut === null
        ? undefined
        : {
            key: { origin, basis: "stamp", reason } as UsageOrigins.UsageOriginKey,
            reroots: false,
            runId,
            atMs: 0,
          },
    );
    const bound = command!.usageOrigin;
    assert.strictEqual(bound === undefined ? null : `${bound.origin} ${bound.reason}`, expected);
    // A value replaces the pointer; with none, the turn names its causes as before.
    assert.strictEqual(command!.causedBy === undefined, expected !== null);
  }),
);

const serverStartedAt = DateTime.makeUnsafe("2026-10-03T12:30:00.000Z");
const restartLine = `The T3 server restarted at ${DateTime.formatIso(serverStartedAt)}.\n`;

const crewId = ThreadId.make("thread:crew");

/**
 * Starts the server for a pinned coordinator and its crew, both cut by the restart, then runs the
 * coordinator's continuation after the crew's own continuation has started.
 */
const pinnedContinuationDispatches = (projection: OrchestrationV2ThreadProjection) =>
  Effect.gen(function* () {
    const dispatches: Array<Extract<OrchestrationV2Command, { type: "message.dispatch" }>> = [];
    const thread = { ...projection.thread, coordinator: true };
    const shellThread = (id: ThreadId, status: string, extra: Record<string, unknown> = {}) => ({
      ...thread,
      id,
      title: id,
      status,
      activeRunId: null,
      latestRunStartedAt: now,
      latestRunStopRequested: false,
      snoozedUntil: null,
      settledOverride: null,
      ...extra,
    });
    let crewStatus = "cancelled";
    const layer = Layer.merge(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        serverStartedAt: Effect.succeed(serverStartedAt),
        getShellSnapshot: () =>
          Effect.succeed({
            threads: [
              shellThread(threadId, "cancelled"),
              shellThread(crewId, crewStatus, { coordinator: undefined, crewOf: threadId }),
            ],
          } as never),
        getThreadRecords: () =>
          Effect.succeed({
            ...projection,
            thread,
            messages: [
              ...projection.messages,
              ...dispatches.map((command) => ({ id: command.messageId })),
            ],
          } as never),
        restartContinuationPending: () => Effect.succeed(true),
        recoverDelegatedTask: () => Effect.void,
        restartedFor: Effect.succeed(null),
        noteUnresumedRestartCut: () => Effect.void,
        dispatch: (command) => {
          if (command.type === "message.dispatch") dispatches.push(command);
          return Effect.succeed({} as never);
        },
      }),
      ServerSettings.layerTest({ continueThreadsAfterServerUpdate: true }),
    );
    yield* notifyCoordinators().pipe(Effect.provide(layer));
    crewStatus = "running";
    yield* continueRestartedRun({ threadId, sourceRunId: runId }).pipe(Effect.provide(layer));
    return dispatches;
  });

it.effect("opens a pinned coordinator's resumed turn with its restart note", () =>
  Effect.gen(function* () {
    const dispatches = yield* pinnedContinuationDispatches(cutMidTurn());
    assert.lengthOf(dispatches, 1);
    const [command] = dispatches;
    assert.equal(command!.messageId, `message:restart-continuation:${runId}`);
    assert.isTrue(command!.text.startsWith(restartLine));
    assert.include(command!.text, `- ${crewId} (${crewId})`);
    assert.include(command!.text, "Continue where you left off.");
  }),
);

it.effect("tells a pinned coordinator about the restart when its continuation declines", () =>
  Effect.gen(function* () {
    const dispatches = yield* pinnedContinuationDispatches({
      ...cutMidTurn(),
      turnItems: [{ id: "turn-item:interrupt", runId, type: "run_interrupt_request" }],
    } as unknown as OrchestrationV2ThreadProjection);
    assert.lengthOf(dispatches, 1);
    const [command] = dispatches;
    assert.equal(
      command!.messageId,
      `message:restart-note:${threadId}:${DateTime.formatIso(serverStartedAt)}`,
    );
    assert.isTrue(command!.text.startsWith(restartLine));
    assert.include(command!.text, `- ${crewId} (${crewId})`);
    assert.notInclude(command!.text, "Continue where you left off.");
  }),
);
