import { assert, describe, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

import { Provider, Story, Thread } from "../Story.ts";

const statusOf = (projection: OrchestrationV2ThreadProjection, id: string) =>
  projection.runtimeRequests.find((request) => request.id === id)?.status;

/** Fork (5fbd189f2d): a stopped turn expires its approvals too, not only its questions. */
describe("Fork: requests a provider turn can no longer answer", () => {
  const story = Story.make({ name: "fork-turn-end-requests" });

  it.effect.each(["interrupted", "failed"] as const)(
    "expires a turn's live questions and approvals when it ends %s",
    (ending) => {
      const t1 = Thread.ref(`turn-end-${ending}`);
      return story(
        Story.runningTurn(t1, "run the migration"),
        Story.emit(Provider.approvalRequest(t1, { id: "approval" })),
        Story.emit(Provider.userInputRequest(t1, { id: "question" })),
        Story.emit(Provider.userInputRequest(t1, { id: "async", responseMode: "message" })),
        Story.emit(
          ending === "interrupted"
            ? Provider.turnInterrupted(t1)
            : Provider.turnFailed(t1, { message: "provider crashed" }),
        ),
        Story.runs(t1, [ending]),
        Story.projection(t1, (p) => {
          assert.equal(statusOf(p, "approval"), "expired");
          assert.equal(statusOf(p, "question"), "expired");
          // The next user message answers a message-mode question, so it stays open.
          assert.equal(statusOf(p, "async"), "pending");
        }),
      );
    },
  );

  it.effect(
    "keeps a completed turn's approvals, which a background subagent may still answer",
    () => {
      const t1 = Thread.ref("turn-end-completed");
      return story(
        Story.runningTurn(t1, "delegate in the background"),
        Story.emit(Provider.approvalRequest(t1, { id: "approval" })),
        Story.emit(Provider.userInputRequest(t1, { id: "question" })),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          assert.equal(statusOf(p, "approval"), "pending");
          assert.equal(statusOf(p, "question"), "expired");
        }),
      );
    },
  );

  it.effect("keeps an approval the provider retains past an interrupted turn", () => {
    const t1 = Thread.ref("turn-end-retained");
    return story(
      Story.runningTurn(t1, "delegate in the background"),
      Story.emit(Provider.approvalRequest(t1, { id: "approval-child" })),
      Story.emit(Provider.approvalRequest(t1, { id: "approval-own" })),
      Story.emit(Provider.turnInterrupted(t1, { retainRequests: ["approval-child"] })),
      Story.projection(t1, (p) => {
        assert.equal(statusOf(p, "approval-child"), "pending");
        assert.equal(statusOf(p, "approval-own"), "expired");
      }),
    );
  });
});
