import {
  MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type ProviderTurnId,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

type SessionRuntime = ProviderAdapter.ProviderAdapterV2SessionRuntime;
type ProviderEvent = ProviderAdapter.ProviderAdapterV2Event;
type QuestionItem = Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }>;

/** Muse takes at most 500 characters in a typed answer. */
export const ASKED_IN_CHAT_ANSWER =
  "Not answered yet. This app has no question box, so your question and its options were posted in the chat as an ordinary message. Do not ask again or guess an answer: end your turn, and the user's reply arrives as their next message. From now on, ask questions in your message text.";

const isGenericHeader = (header: string) => /^Question(?: \d+)?$/.test(header);

const questionText = (question: OrchestrationV2UserInputQuestion) =>
  [
    ...(isGenericHeader(question.header) || question.header === question.question
      ? []
      : [`**${question.header}**`]),
    question.question,
    ...(question.options.length === 0
      ? []
      : [
          question.options
            .map(({ label, description }, index) =>
              description === label
                ? `${index + 1}. ${label}`
                : `${index + 1}. ${label}: ${description}`,
            )
            .join("\n"),
        ]),
    ...(question.multiSelect === true ? ["You can pick more than one."] : []),
  ].join("\n\n");

const questionsAsChatText = (questions: ReadonlyArray<OrchestrationV2UserInputQuestion>) =>
  questions.map(questionText).join("\n\n");

const chatMessageEvents = (
  event: Extract<ProviderEvent, { readonly type: "turn_item.updated" }>,
  item: QuestionItem,
): ReadonlyArray<ProviderEvent> => {
  const { requestId, questions, questionAnswer: _answer, responseMode: _mode, ...base } = item;
  const text = questionsAsChatText(questions);
  const messageId = MessageId.make(`message:question:${requestId}`);
  const message: OrchestrationV2ConversationMessage = {
    createdBy: "agent",
    creationSource: "provider",
    id: messageId,
    threadId: item.threadId,
    runId: item.runId,
    nodeId: item.nodeId,
    role: "assistant",
    text,
    attachments: [],
    streaming: false,
    createdAt: item.updatedAt,
    updatedAt: item.updatedAt,
  };
  return [
    { type: "message.updated", driver: event.driver, message },
    {
      ...event,
      turnItem: {
        ...base,
        type: "assistant_message",
        status: "completed",
        title: null,
        completedAt: item.updatedAt,
        messageId,
        text,
        streaming: false,
      },
    },
  ];
};

const withoutQuestionRequest = (event: ProviderEvent): ReadonlyArray<ProviderEvent> => {
  if (event.type === "runtime_request.updated" && event.runtimeRequest.kind === "user_input") {
    return [];
  }
  if (event.type === "node.updated" && event.node.kind === "user_input_request") {
    if (event.node.status !== "waiting") return [];
    return [
      {
        ...event,
        node: {
          ...event.node,
          kind: "assistant_message",
          status: "completed",
          runtimeRequestId: null,
          completedAt: event.node.startedAt,
        },
      },
    ];
  }
  if (event.type === "turn_item.updated" && event.turnItem.type === "user_input_request") {
    return event.turnItem.status === "waiting" ? chatMessageEvents(event, event.turnItem) : [];
  }
  return [event];
};

type TurnItemEvent = Extract<ProviderEvent, { readonly type: "turn_item.updated" }>;
type AskedEvent = Omit<TurnItemEvent, "turnItem"> & { readonly turnItem: QuestionItem };

/**
 * The timeline folds a finished turn's work away and leaves its last message, which is also the
 * reply an outside agent reads. An agent can still say something after its question, so a completed
 * turn then ends by repeating the question. A repeat, since a stored item keeps its place.
 */
const makeQuestionRepeater = () => {
  type Turn = { readonly asked: Array<AskedEvent>; readonly lastOrdinals: Map<ThreadId, number> };
  const turns = new Map<ProviderTurnId, Turn>();
  const note = (event: TurnItemEvent) => {
    const { turnItem } = event;
    const { providerTurnId, threadId, ordinal } = turnItem;
    if (providerTurnId === null) return;
    const asked = turnItem.type === "user_input_request" && turnItem.status === "waiting";
    let turn = turns.get(providerTurnId);
    if (turn === undefined) {
      if (!asked) return;
      turn = { asked: [], lastOrdinals: new Map() };
      turns.set(providerTurnId, turn);
    }
    turn.lastOrdinals.set(threadId, Math.max(ordinal, turn.lastOrdinals.get(threadId) ?? 0));
    if (asked) turn.asked.push({ ...event, turnItem });
  };
  const repeat = (
    event: Extract<ProviderEvent, { readonly type: "turn.terminal" }>,
    now: DateTime.Utc,
  ): ReadonlyArray<ProviderEvent> => {
    const turn = turns.get(event.providerTurnId);
    turns.delete(event.providerTurnId);
    if (turn === undefined || event.status !== "completed") return [event];
    const repeated = turn.asked.flatMap((asked): ReadonlyArray<ProviderEvent> => {
      const { id, requestId, threadId, ordinal } = asked.turnItem;
      const last = turn.lastOrdinals.get(threadId) ?? ordinal;
      if (last === ordinal) return [];
      turn.lastOrdinals.set(threadId, last + 1);
      return [
        {
          ...asked,
          turnItem: {
            ...asked.turnItem,
            id: TurnItemId.make(`${id}:repeat`),
            requestId: RuntimeRequestId.make(`${requestId}:repeat`),
            ordinal: last + 1,
            startedAt: now,
            updatedAt: now,
          },
        },
      ];
    });
    return [...repeated, event];
  };
  return (event: ProviderEvent): Effect.Effect<ReadonlyArray<ProviderEvent>> => {
    if (event.type === "turn_item.updated") note(event);
    if (event.type !== "turn.terminal" || !turns.has(event.providerTurnId)) {
      return Effect.succeed(withoutQuestionRequest(event));
    }
    return Effect.map(DateTime.now, (now) => repeat(event, now).flatMap(withoutQuestionRequest));
  };
};

/**
 * T3 has no question box, so a question an agent still raises becomes an ordinary message in the
 * chat, and the agent is answered at once so its turn cannot wait on it. Each adapter switches its
 * agent's question tool off where the protocol allows; this covers what is left, for every provider.
 */
export const withQuestionsInChat = Effect.fn("withQuestionsInChat")(function* (
  runtime: SessionRuntime,
) {
  const scope = yield* Effect.scope;
  const repeatQuestions = makeQuestionRepeater();
  const release = (item: QuestionItem) => {
    const { requestId, questions } = item;
    const answer = runtime.respondToRuntimeRequest({
      requestId,
      answers: Object.fromEntries(questions.map(({ id }) => [id, ASKED_IN_CHAT_ANSWER])),
    });
    // A form or dialog may take our text as the user's value, so those are cancelled; an adapter
    // that has no way to cancel refuses, and its agent gets the text.
    return (
      questions.length > 0 && questions.every((question) => question.allowCustomAnswer === true)
        ? answer
        : runtime.respondToRuntimeRequest({ requestId }).pipe(Effect.catch(() => answer))
    ).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not release an agent from a question posted in the chat.", {
          requestId,
          cause,
        }),
      ),
    );
  };
  return {
    ...runtime,
    events: runtime.events.pipe(
      // Forked: an adapter may need this event pump to keep running before it accepts the answer.
      Stream.tap((event) =>
        event.type === "turn_item.updated" &&
        event.turnItem.type === "user_input_request" &&
        event.turnItem.status === "waiting" &&
        event.turnItem.responseMode !== "message"
          ? release(event.turnItem).pipe(Effect.forkIn(scope), Effect.asVoid)
          : Effect.void,
      ),
      Stream.mapEffect(repeatQuestions),
      Stream.flattenIterable,
    ),
  } satisfies SessionRuntime;
});
