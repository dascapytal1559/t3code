import { assert, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  type OrchestrationV2UserInputQuestion,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { ASKED_IN_CHAT_ANSWER } from "@t3tools/shared/questionsInChat";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const threadId = ThreadId.make("thread-question");
const requestId = RuntimeRequestId.make("request-question");
const nodeId = NodeId.make("node-question");
const runId = RunId.make("run-question");
const at = DateTime.makeUnsafe(0);

const providerTurnId = ProviderTurnId.make("turn-question");

const questionEvents = (
  question: OrchestrationV2UserInputQuestion,
): ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event> => [
  {
    type: "node.updated",
    driver,
    node: {
      id: nodeId,
      threadId,
      runId,
      parentNodeId: null,
      rootNodeId: nodeId,
      kind: "user_input_request",
      status: "waiting",
      countsForRun: false,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      runtimeRequestId: requestId,
      checkpointScopeId: null,
      startedAt: at,
      completedAt: null,
    },
  },
  {
    type: "turn_item.updated",
    driver,
    turnItem: {
      id: TurnItemId.make("item-question"),
      threadId,
      runId,
      nodeId,
      providerThreadId: null,
      providerTurnId,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "waiting",
      title: null,
      startedAt: at,
      completedAt: null,
      updatedAt: at,
      type: "user_input_request",
      requestId,
      questions: [question],
    },
  },
  {
    type: "runtime_request.updated",
    driver,
    threadId,
    runtimeRequest: {
      id: requestId,
      nodeId,
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: "pending",
      responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session") },
      createdAt: at,
      resolvedAt: null,
    },
  },
];

/** What an agent says after its question, and the end of its turn. */
const closingEvents: ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event> = [
  {
    type: "turn_item.updated",
    driver,
    turnItem: {
      id: TurnItemId.make("item-closing"),
      threadId,
      runId,
      nodeId,
      providerThreadId: null,
      providerTurnId,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 2,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "assistant_message",
      messageId: MessageId.make("message-closing"),
      text: "I asked above.",
      streaming: false,
    },
  },
  {
    type: "turn.terminal",
    driver,
    providerThreadId: ProviderThreadId.make("provider-thread"),
    providerTurnId,
    runOrdinal: 1,
    status: "completed",
    failure: null,
    threadDisposition: "reusable",
  },
];

const question: OrchestrationV2UserInputQuestion = {
  id: "drink",
  header: "Drink",
  question: "Which drink?",
  options: [
    { label: "Tea", description: "Hot" },
    { label: "Water", description: "Water" },
  ],
};

it.effect.each([
  { name: "cancels where the agent accepts that", refusesCancel: false, question, responses: 1 },
  { name: "answers in words where it must", refusesCancel: true, question, responses: 2 },
  {
    name: "answers in words where any text is welcome",
    refusesCancel: false,
    question: { ...question, allowCustomAnswer: true },
    responses: 1,
  },
])("posts an agent's question in the chat and $name", (testCase) =>
  Effect.gen(function* () {
    const responses =
      yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2RuntimeRequestResponseInput>();
    const adapter = {
      instanceId,
      driver,
      openSession: () =>
        Effect.succeed({
          events: Stream.fromIterable([...questionEvents(testCase.question), ...closingEvents]),
          respondToRuntimeRequest: (
            input: ProviderAdapter.ProviderAdapterV2RuntimeRequestResponseInput,
          ) =>
            Queue.offer(responses, input).pipe(
              Effect.andThen(
                testCase.refusesCancel && input.answers === undefined
                  ? new ProviderAdapter.ProviderAdapterProtocolError({
                      driver,
                      detail: "requires answers",
                    })
                  : Effect.void,
              ),
            ),
        }),
    } as unknown as ProviderAdapter.ProviderAdapterV2["Service"];
    const instance = {
      instanceId,
      driverKind: driver,
      snapshot: {
        getSnapshot: Effect.succeed({ version: null }),
        refresh: Effect.succeed({ version: null }),
      },
      orchestrationAdapter: adapter,
    } as unknown as ProviderInstance;
    const registry = yield* Effect.service(ProviderAdapterRegistry.ProviderAdapterRegistryV2).pipe(
      Effect.provide(
        ProviderAdapterRegistry.layerFromProviderInstanceRegistry.pipe(
          Layer.provide([
            ModelManifest.layerTest,
            Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
              getInstance: () => Effect.succeed(instance),
            } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]),
          ]),
        ),
      ),
    );
    const runtime = yield* (yield* registry.get(instanceId)).openSession({
      threadId,
      providerSessionId: ProviderSessionId.make("session"),
      modelSelection: { instanceId, model: "test-model" },
      runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: "/workspace" },
    });
    const events = Array.from(yield* Stream.runCollect(runtime.events));

    assert.deepEqual(
      events.map((event) => event.type),
      [
        "node.updated",
        "message.updated",
        "turn_item.updated",
        "turn_item.updated",
        "message.updated",
        "turn_item.updated",
        "turn.terminal",
      ],
    );
    // The agent said something after its question, so the turn ends with the question again.
    const [asked, , , item] = events.slice(2);
    assert.equal(asked?.type === "turn_item.updated" ? asked.turnItem.ordinal : undefined, 1);
    if (item?.type !== "turn_item.updated" || item.turnItem.type !== "assistant_message") {
      return assert.fail("The question did not become a chat message.");
    }
    assert.equal(item.turnItem.text, "**Drink**\n\nWhich drink?\n\n1. Tea: Hot\n2. Water");
    assert.equal(item.turnItem.status, "completed");
    assert.equal(item.turnItem.ordinal, 3);
    assert.equal(item.turnItem.id, "item-question:repeat");

    const answered = yield* Queue.takeN(responses, testCase.responses);
    assert.deepEqual(
      answered.at(-1)?.answers,
      testCase.responses === 2 || testCase.question.allowCustomAnswer === true
        ? { drink: ASKED_IN_CHAT_ANSWER }
        : undefined,
    );
    assert.isAtMost(ASKED_IN_CHAT_ANSWER.length, 500);
  }).pipe(Effect.scoped),
);
