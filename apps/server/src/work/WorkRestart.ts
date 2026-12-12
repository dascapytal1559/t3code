import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What the seat hears at a server start: the pass's result, in place of the generic note. */
export interface SeatWake {
  readonly threadId: ThreadId;
  /** Null for a seat that wakes only when needed, when nothing needs it: it hears nothing. */
  readonly text: string | null;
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
    /** Runs the pass for this server start: the seat's wake, or undefined with no seat. */
    readonly reconcile: Effect.Effect<SeatWake | undefined>;
    /** Waits until each continuation the pass is watching has settled and been decided. */
    readonly settled: Effect.Effect<void>;
  }
>()("t3/work/WorkRestart") {}
