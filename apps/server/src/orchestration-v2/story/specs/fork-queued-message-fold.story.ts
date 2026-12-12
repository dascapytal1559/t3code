import { assert, describe, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

import { Provider, Story, Thread } from "../Story.ts";

const queuedTexts = (projection: OrchestrationV2ThreadProjection) =>
  projection.runs
    .filter((run) => run.status === "queued")
    .map((run) => projection.messages.find((message) => message.id === run.userMessageId)?.text);

/** Fork (e98ad46c77): a message queued behind the same sender's queued one joins it. */
describe("Fork: Queued messages from one sender join", () => {
  const story = Story.make({ name: "fork-queued-message-fold" });

  it.effect("an agent's second queued message joins its first, and both run in one turn", () => {
    const t1 = Thread.ref("fold-agent");
    const fromLead = {
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: Thread.ref("fold-agent-lead"),
    } as const;
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.queue(t1, "ALPHA", fromLead)),
      Story.when(Thread.queue(t1, "BRAVO", fromLead)),
      // The older queued message leaves the queue the way Remove does.
      Story.runs(t1, ["running", "cancelled", "queued"]),
      Story.projection(t1, (p) => assert.deepEqual(queuedTexts(p), ["ALPHA\n\nBRAVO"])),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, /ALPHA\n\nBRAVO$/),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed", "cancelled", "completed"]),
    );
  });

  it.effect("a person's send behind their stopped queue joins it and releases the hold", () => {
    const t1 = Thread.ref("fold-stopped-queue");
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.queue(t1, "queued")),
      Story.when(Thread.stop(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      // Sent while the provider is still stopping the turn.
      Story.when(Thread.send(t1, "sent")),
      Story.projection(t1, (p) => {
        assert.deepEqual(queuedTexts(p), ["queued\n\nsent"]);
        assert.isFalse(p.runs.some((run) => run.status === "queued" && run.queueHeld === true));
      }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t1)),
      Story.turnStarts(t1, "queued\n\nsent"),
      Story.emit(Provider.turnCompleted(t1)),
      // The joined run keeps the hold Stop gave it; only the run that took its place is released.
      Story.runs(t1, ["interrupted", "cancelled:held", "completed"]),
    );
  });
});
