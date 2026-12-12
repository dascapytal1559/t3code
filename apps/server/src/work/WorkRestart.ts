import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What the seat hears at a server start: the pass's result, in place of the generic note. */
export interface SeatWake {
  readonly threadId: ThreadId;
  /** Null for a seat that wakes only when needed, when nothing needs it: it hears nothing. */
  readonly text: string | null;
}

export interface PassResult {
  /** Undefined with no seat, or when the pass could not run. */
  readonly seat: SeatWake | undefined;
  /** Startup went on without the pass, so T3 may have continued cut turns by now. */
  readonly late: boolean;
}

/**
 * Fork: the work record's pass at each server start. It finds the workers a restart cut that T3
 * cannot continue, nudges each once, and tells the seat what it found. Built in
 * `WorkRestartLive.ts`, so the restart note reaches this tag without importing T3's restart code
 * back. See fork/README.md, "Work record".
 */
export class WorkRestart extends Context.Service<
  WorkRestart,
  {
    /**
     * Runs the pass for this server start, then `tell`. While the record's program is not up yet
     * it returns, so startup goes on, and does both once the program answers; after ten minutes
     * without it, `tell` runs alone.
     */
    readonly reconcile: (tell: (result: PassResult) => Effect.Effect<void>) => Effect.Effect<void>;
    /** Waits until T3 has continued this thread's cut turn, or has decided not to. */
    readonly resumeSettled: (threadId: ThreadId) => Effect.Effect<void>;
    /** Waits until every worker the pass is watching is decided, and a late pass has ended. */
    readonly settled: Effect.Effect<void>;
  }
>()("t3/work/WorkRestart") {}
