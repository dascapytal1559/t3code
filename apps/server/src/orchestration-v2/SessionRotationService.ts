import {
  CommandId,
  isPinnedAgentThread,
  resolveProjectProviderInstanceEnabled,
  type ThreadId,
  threadNextModelSelection,
} from "@t3tools/contracts";
import {
  agentCacheCold,
  agentContextFullChoice,
  startsFreshOnModelChange,
} from "@t3tools/shared/agentContextPolicy";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { coldClearRule } from "./ColdClear.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import { compactedSinceLatestUsage, sessionRotationDue } from "./SessionRotation.ts";

/**
 * Fork: a pinned agent's own new session, at a turn's end near Claude's auto-compact point, after
 * a turn that could not take a waiting model pick, or once its session turns cold. It rotates
 * there and then, as the agent's own wakes would reach the old session first. Timers are
 * re-derived after every run and at start, so a restart loses none.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projects = yield* ProjectStore.ProjectStoreV2;

  const rotateWhenDue = Effect.fn("SessionRotationService.rotateWhenDue")(
    function* (threadId: ThreadId) {
      // Loops after a wait: the thread or its settings may have moved on.
      while (true) {
        const current = yield* settings.getSettings;
        const thread = yield* projections.getThread(threadId);
        if (
          !isPinnedAgentThread(thread) ||
          !resolveProjectProviderInstanceEnabled(
            current,
            thread.projectId,
            threadNextModelSelection(thread).instanceId,
          )
        )
          return;
        const project = Option.getOrUndefined(yield* projects.get(thread.projectId));
        const contextFull = agentContextFullChoice(project) === "newSession";
        const coldRule =
          agentCacheCold(current, thread, project).choice === "newSession"
            ? coldClearRule(thread, project)
            : undefined;
        const modelChange =
          thread.modelPick !== undefined && startsFreshOnModelChange(thread, project);
        if (!contextFull && !modelChange && coldRule === undefined) return;
        // The latest run, queued and active runs, and rolled-back runs whose items it ignores.
        const runStatuses = [
          "queued",
          "preparing",
          "starting",
          "running",
          "waiting",
          "rolled_back",
        ] as const;
        const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
          runStatuses,
          includeLatestRun: true,
        });
        // A queued message runs next on the current session.
        if (runs.some((run) => run.status === "queued")) return;
        const latestRunId = runs.reduce<(typeof runs)[number] | undefined>(
          (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
          undefined,
        )?.id;
        if (latestRunId === undefined) return;
        const activeProviderThreadIds =
          thread.activeProviderThreadId === null ? [] : [thread.activeProviderThreadId];
        const records = yield* projections.getThreadRecords(
          threadId,
          [
            "runs",
            "messages",
            "providerThreads",
            "providerTurns",
            "runtimeRequests",
            "turnItems",
            "contextTransfers",
          ],
          {
            messageRunIds: [latestRunId],
            turnItemStatuses: ["pending", "running", "waiting"],
            runStatuses,
            includeLatestRun: true,
            providerThreadIds: activeProviderThreadIds,
            providerTurnThreadIds: activeProviderThreadIds,
            latestProviderTurnUsageOnly: true,
            runtimeRequestStatuses: ["pending"],
            contextTransferStatuses: ["pending"],
          },
        );
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const due = sessionRotationDue(records, nowMs, { contextFull, modelChange, coldRule });
        if (due === null) return;
        if (
          due.reason !== "model_changed" &&
          (yield* compactedSinceLatestUsage(
            projections,
            threadId,
            thread.activeProviderThreadId,
            records.providerTurns,
          ))
        )
          return;
        if (due.reason === "cold" && nowMs < due.atMs) {
          yield* Effect.sleep(Duration.millis(due.atMs - nowMs));
          continue;
        }
        yield* orchestrator
          .dispatch({
            type: "thread.session.rotate",
            // One rotation per idle spell, even across restarts and duplicate events.
            commandId: CommandId.make(`server:session-rotation:${threadId}:${due.runId}`),
            threadId,
            whenIdleAfterRunId: due.runId,
          })
          .pipe(
            Effect.catchTags({
              OrchestratorIdleWorkLandedError: (error) =>
                Effect.logInfo("session rotation dropped: work landed first", {
                  threadId,
                  reason: due.reason,
                  commandId: error.commandId,
                }),
            }),
          );
        return;
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => Effect.logWarning("session rotation skipped", { threadId, cause }),
        ),
      ),
  );

  const start = Effect.fn("SessionRotationService.start")(function* () {
    // Keyed by thread: a run that ends replaces the waiting timer.
    const timers = yield* FiberMap.make<ThreadId>();
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        // A failed run matters to a waiting model pick: the old account's limit may have ended it.
        event.type === "run.updated" &&
        (event.payload.status === "completed" || event.payload.status === "failed")
          ? FiberMap.run(timers, event.threadId, rotateWhenDue(event.threadId))
          : Effect.void,
      ),
    );
    // A session that went idle before this start has no run left to end.
    yield* forkParked(
      projections.getShellSnapshot().pipe(
        Effect.flatMap(({ threads }) =>
          Effect.forEach(
            threads.filter((thread) => isPinnedAgentThread(thread) && thread.archivedAt === null),
            (thread) => FiberMap.run(timers, thread.id, rotateWhenDue(thread.id)),
            { discard: true },
          ),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("session rotation could not read threads at start", { cause }),
        ),
      ),
    );
  });
  return { start };
});
