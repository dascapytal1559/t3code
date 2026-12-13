import type { WorkReadError, WorkReportResult } from "@t3tools/contracts";
import type { WorkAttempt } from "@t3tools/work-client/protocol";
import type { ReportFields, WorkRefused } from "@t3tools/work-engine/commands";
import { LAPSE_AFTER_MS } from "@t3tools/work-engine/model";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as WorkRecord from "./WorkRecord.ts";
import { newRequestId } from "./recordWatchers.ts";

export type WorkReport = Schema.Struct.Type<typeof ReportFields>;

/**
 * Fork: the work record's workers as T3 serves them: which threads may report, and their
 * reports. Which threads are workers is kept from the record as it changes, so listing an
 * agent's tools never waits on the record. See fork/README.md, "Work record".
 */
export class WorkAttempts extends Context.Service<
  WorkAttempts,
  {
    /**
     * Whether a thread is offered the report tool: it is a worker's, or a launch is under way.
     * A launch's thread lists its tools before the record binds it.
     */
    readonly mayReport: (threadId: string) => Effect.Effect<boolean>;
    /** Records a worker's report, stamped with the thread it came from. */
    readonly report: (
      threadId: string,
      report: WorkReport,
    ) => Effect.Effect<WorkReportResult, WorkRefused | WorkReadError>;
  }
>()("t3/work/WorkAttempts") {}

const reportTo = (record: WorkRecord.WorkRecord["Service"]): WorkAttempts["Service"]["report"] =>
  Effect.fn("WorkAttempts.report")(function* (threadId, fields) {
    const requestId = yield* newRequestId(`report:${threadId}`);
    const result = yield* record.execute(
      { type: "report.add", threadId, ...fields },
      { door: "agent", actor: threadId, requestId },
    );
    const attempt = String(result.attempt);
    const request = typeof result.request === "number" ? result.request : undefined;
    return {
      attempt,
      recorded: result.recorded === true,
      ...(request === undefined ? {} : { request }),
      message:
        result.recorded !== true
          ? "Firstmate already has this report. Carry on."
          : request !== undefined
            ? `Recorded, and firstmate is asked (request ${request}).`
            : "Recorded.",
    } satisfies WorkReportResult;
  });

const make = Effect.gen(function* () {
  const record = yield* WorkRecord.WorkRecord;
  // Null until an installed program answers. An agent lists its tools once, so a worker T3 resumes
  // before then is offered the report tool as every thread is, rather than left without it.
  const open = yield* Ref.make<ReadonlyArray<WorkAttempt> | null>(
    (yield* record.installed) ? null : [],
  );
  // A record it cannot read keeps the workers it last knew.
  yield* record.changes.pipe(
    Stream.mapEffect(() => record.listAttempts.pipe(Effect.option)),
    Stream.runForEach((attempts) =>
      attempts._tag === "Some" ? Ref.set(open, attempts.value) : Effect.void,
    ),
    Effect.forkScoped,
  );

  // Untraced: every request to `/mcp` from a thread asks it.
  const mayReport: WorkAttempts["Service"]["mayReport"] = Effect.fnUntraced(function* (threadId) {
    const attempts = yield* Ref.get(open);
    if (attempts === null) return true;
    const now = yield* Clock.currentTimeMillis;
    return attempts.some(
      (attempt) =>
        attempt.threadId === threadId ||
        // An unbound attempt older than this has lapsed, so it opens no new thread's tools.
        (attempt.threadId === null && now - Date.parse(attempt.openedAt) < LAPSE_AFTER_MS),
    );
  });

  return WorkAttempts.of({ mayReport, report: reportTo(record) });
});

export const layer = Layer.effect(WorkAttempts, make);

// Fork: offers `t3_work_report` to no thread and follows no record changes until FirstMate reads
// reports; wm-phase3-fm-reports connects `layer` in its place.
export const layerUnoffered = Layer.effect(
  WorkAttempts,
  Effect.map(WorkRecord.WorkRecord, (record) =>
    WorkAttempts.of({
      mayReport: Effect.fnUntraced(function* () {
        return yield* Effect.succeed(false);
      }),
      report: reportTo(record),
    }),
  ),
);
