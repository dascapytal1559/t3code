import { assert, describe, it } from "@effect/vitest";
import { RuntimeRequestId } from "@t3tools/contracts";

import { Provider, Story, Thread } from "../Story.ts";

/** Fork (c5e72ff885): an agent that answers a question for the user is named as its author. */
describe("Fork: Answers an agent gives for the user", () => {
  const story = Story.make({ name: "fork-agent-answers" });

  it.effect.each([
    ["an agent", "agent", "mcp"],
    ["the user", "user", "server"],
  ] as const)("the reply to a message-mode question comes from %s", ([, by, source]) => {
    const t1 = Thread.ref(`answered-by-${by}`);
    return story(
      Story.runningTurn(t1, "ask which color"),
      Story.emit(Provider.userInputRequest(t1, { id: "q-color", responseMode: "message" })),
      Story.emit(
        Provider.turnItem(t1, {
          id: "item:q-color",
          type: "user_input_request",
          status: "waiting",
          requestId: RuntimeRequestId.make("q-color"),
          questions: [{ id: "color", header: "Color", question: "Which color?", options: [] }],
          responseMode: "message",
        }),
      ),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(
        Thread.respond(t1, "q-color", {
          answers: { color: "Blue" },
          ...(by === "agent" ? { createdBy: "agent", creationSource: "mcp" } : {}),
        }),
      ),
      Story.turnStarts(t1),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (p) => {
        const request = p.runtimeRequests.find((candidate) => candidate.id === "q-color");
        assert.equal(request?.status, "resolved");
        assert.equal(request?.respondedBy, by === "agent" ? "agent" : undefined);
        const answer = p.messages.find((message) => message.id === "async-answer:q-color");
        assert.include(answer, { createdBy: by, creationSource: source });
      }),
    );
  });
});
