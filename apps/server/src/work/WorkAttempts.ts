import type { WorkReadError, WorkReportResult } from "@t3tools/contracts";
import { type AttemptListing, listAttempts } from "@t3tools/work-engine/attempts";
import type { ReportFields, WorkRefused } from "@t3tools/work-engine/commands";
import { LAPSE_AFTER_MS } from "@t3tools/work-engine/model";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as WorkRecord from "./WorkRecord.ts";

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

const make = Effect.gen(function* () {
  const record = yield* WorkRecord.WorkRecord;
  const open = yield* Ref.make<ReadonlyArray<AttemptListing>>([]);
  // A record it cannot read keeps the workers it last knew.
  yield* record.changes.pipe(
    Stream.mapEffect(() => record.read(listAttempts()).pipe(Effect.option)),
    Stream.runForEach((attempts) =>
      attempts._tag === "Some" ? Ref.set(open, attempts.value) : Effect.void,
    ),
    Effect.forkScoped,
  );

  // Untraced: every request to `/mcp` from a thread asks it.
  const mayReport: WorkAttempts["Service"]["mayReport"] = Effect.fnUntraced(function* (threadId) {
    const now = yield* Clock.currentTimeMillis;
    return (yield* Ref.get(open)).some(
      (attempt) =>
        attempt.threadId === threadId ||
        // An unbound attempt older than this has lapsed, so it opens no new thread's tools.
        (attempt.threadId === null && now - Date.parse(attempt.openedAt) < LAPSE_AFTER_MS),
    );
  });

  const report: WorkAttempts["Service"]["report"] = Effect.fn("WorkAttempts.report")(
    function* (threadId, fields) {
      const requestId = `report-${threadId}-${yield* Clock.currentTimeMillis}-${yield* Random.nextIntBetween(0, 0x7fffffff)}`;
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
    },
  );

  return WorkAttempts.of({ mayReport, report });
});

export const layer = Layer.effect(WorkAttempts, make);
