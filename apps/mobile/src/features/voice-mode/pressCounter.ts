/** Two runs of the button's action closer than this are one press reported twice, not two presses. */
export const PRESS_ECHO_MS = 250;

/** A press that counted: its number in the run, and what the run's first press carried. */
export interface CountedPress<T> {
  readonly count: number;
  readonly first: T;
}

export type StartTimer = (ms: number, done: () => void) => () => void;

const startTimeout: StartTimer = (ms, done) => {
  const timeout = setTimeout(done, ms);
  return () => clearTimeout(timeout);
};

/**
 * Counts presses in a row, for a button that reports each press on its own and never says a run
 * of them is over. Only a window running out can say that: each press opens a fresh one, and a
 * run that reaches the most presses that can mean anything ends at once.
 */
export class PressCounter<T> {
  private run: {
    readonly first: T;
    readonly limit: number;
    count: number;
    until: number;
    cancel: () => void;
  } | null = null;
  private last = Number.NEGATIVE_INFINITY;
  private readonly settle: (first: T, count: number) => void;
  private readonly startTimer: StartTimer;

  constructor(
    /** A run ended by its window running out, after `count` presses. */
    settle: (first: T, count: number) => void,
    startTimer: StartTimer = startTimeout,
  ) {
    this.settle = settle;
    this.startTimer = startTimer;
  }

  /**
   * A press at `at` milliseconds; null for an echo. A press that starts a run carries `first`,
   * and `limit`, the most presses that run can mean anything with; 1 opens no window.
   */
  press(at: number, window: number, first: T, limit: number): CountedPress<T> | null {
    if (at - this.last < PRESS_ECHO_MS) return null;
    this.last = at;
    const run = this.run;
    if (run) {
      run.cancel();
      if (at < run.until) {
        run.count += 1;
        if (run.count >= run.limit) this.run = null;
        else this.wait(run, at, window);
        return { count: run.count, first: run.first };
      }
      // The window's timer is late: it ran out before this press came.
      this.run = null;
      this.settle(run.first, run.count);
    }
    if (limit > 1) {
      const started = { first, limit, count: 1, until: 0, cancel: () => {} };
      this.run = started;
      this.wait(started, at, window);
    }
    return { count: 1, first };
  }

  /** Forgets a run under way without settling it. */
  reset(): void {
    this.run?.cancel();
    this.run = null;
  }

  private wait(run: NonNullable<PressCounter<T>["run"]>, at: number, window: number): void {
    run.until = at + window;
    run.cancel = this.startTimer(window, () => {
      if (this.run !== run) return;
      this.run = null;
      this.settle(run.first, run.count);
    });
  }
}
