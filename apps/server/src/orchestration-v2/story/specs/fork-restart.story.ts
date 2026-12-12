import { assert, describe, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as Orchestrator from "../../Orchestrator.ts";
import * as ProviderRuntimeRecoveryService from "../../ProviderRuntimeRecoveryService.ts";
import { Provider, Story, Thread } from "../Story.ts";

const notices = (projection: OrchestrationV2ThreadProjection) =>
  projection.turnItems.flatMap((item) => (item.type === "system_notice" ? [item.title] : []));

const requestRestart = Story.act(
  "request a server restart",
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.requestRestart({ reason: "install build", requestedBy: "FirstMate" });
  }),
);

const shutDown = (prepared: boolean) =>
  Story.act(
    prepared ? "prepare resumes, then shut down" : "shut down",
    Effect.gen(function* () {
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      if (prepared) yield* recovery.prepareForShutdown;
      yield* recovery.reconcile("shutdown");
    }),
  );

/** Fork: restart requests (6134769679) and no cancel notice on a resumed turn (eaa3e1036b). */
describe("Fork: Server restarts", () => {
  const autoContinueStory = Story.make({
    name: "fork-restart-on",
    continueThreadsAfterServerUpdate: true,
  });
  const noContinueStory = Story.make({
    name: "fork-restart-off",
    continueThreadsAfterServerUpdate: false,
  });

  it.effect("a turn T3 resumes after a restart shows no cancel notice", () => {
    const t1 = Thread.ref("restart-resumed-notice");
    return autoContinueStory(
      Story.runningTurn(t1, "refactor parser"),
      Story.reconcile("startup"),
      Story.turnStarts(t1),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["cancelled", "completed"]),
      Story.projection(t1, (p) => assert.notInclude(notices(p), "Server restarted")),
    );
  });

  it.effect("a turn a restart cut and T3 does not resume says the server restarted", () => {
    const t1 = Thread.ref("restart-unresumed-notice");
    return noContinueStory(
      Story.runningTurn(t1, "refactor parser"),
      Story.reconcile("startup"),
      Story.runs(t1, ["cancelled"]),
      Story.projection(t1, (p) => assert.include(notices(p), "Server restarted")),
    );
  });

  it.effect("a shutdown leaves a cut run whose resume is already queued without a notice", () => {
    const t1 = Thread.ref("shutdown-prepared");
    return autoContinueStory(
      Story.runningTurn(t1, "refactor parser"),
      shutDown(true),
      Story.projection(t1, (p) => assert.notInclude(notices(p), "Server shut down")),
      // The queued resume runs once the outbox is worked again.
      Story.turnStarts(t1),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (p) => assert.notInclude(notices(p), "Server shut down")),
    );
  });

  it.effect("a shutdown explains a cut run nothing will resume", () => {
    const t1 = Thread.ref("shutdown-unprepared");
    return autoContinueStory(
      Story.runningTurn(t1, "refactor parser"),
      shutDown(false),
      Story.runs(t1, ["cancelled"]),
      Story.projection(t1, (p) => assert.include(notices(p), "Server shut down")),
    );
  });

  it.effect(
    "a pending server restart queues a restart send without stopping the running turn",
    () => {
      const t1 = Thread.ref("restart-send-during-pending-restart");
      return autoContinueStory(
        Story.runningTurn(t1, "first"),
        requestRestart,
        // No interrupt or steer reaches the provider: the story ends with no unanswered call.
        Story.when(Thread.restart(t1, "do this instead")),
        Story.runs(t1, ["running", "queued:held"]),
        Story.projection(t1, (p) => {
          const queued = p.runs.find((run) => run.status === "queued");
          assert.include(queued, { queueHeld: true, restartHold: true });
          assert.equal(
            p.messages.find((message) => message.id === queued?.userMessageId)?.text,
            "do this instead",
          );
          assert.isFalse(p.turnItems.some((item) => item.type === "run_interrupt_request"));
        }),
      );
    },
  );
});
