import { describe, expect, it } from "vite-plus/test";

import { PRESS_ECHO_MS, PressCounter } from "./pressCounter";

const WINDOW = 2000;

/** A counter on a clock the test moves, recording each run its window ended. */
function counter() {
  let now = 0;
  let timers: Array<{ readonly at: number; readonly done: () => void }> = [];
  const settled: Array<string> = [];
  const presses = new PressCounter<string>(
    (first, count) => settled.push(`${first} x${count}`),
    (ms, done) => {
      const timer = { at: now + ms, done };
      timers.push(timer);
      return () => {
        timers = timers.filter((other) => other !== timer);
      };
    },
  );
  return {
    settled,
    pending: () => timers.length,
    /** Moves the clock on, firing every timer that falls due. */
    advance: (ms: number) => {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      for (const timer of due) timer.done();
    },
    press: (value = "plan", limit = 3) => presses.press(now, WINDOW, value, limit),
    /** A press stamped `ms` later than the clock says, as one whose window timer ran late. */
    pressAt: (at: number, value = "plan") => presses.press(at, WINDOW, value, 3),
    reset: () => presses.reset(),
  };
}

describe("PressCounter", () => {
  it("numbers presses inside the window, each press giving the next one a fresh window", () => {
    const c = counter();
    expect(c.press("first")).toEqual({ count: 1, first: "first" });
    c.advance(1900);
    expect(c.press("ignored")).toEqual({ count: 2, first: "first" });
    c.advance(1900);
    expect(c.press("ignored")).toEqual({ count: 3, first: "first" });
    expect(c.settled).toEqual([]);
  });

  it("ends a run at once when it reaches its limit, leaving nothing to settle", () => {
    const c = counter();
    c.press("two at most", 2);
    c.advance(500);
    expect(c.press()).toEqual({ count: 2, first: "two at most" });
    expect(c.pending()).toBe(0);
    c.advance(5000);
    expect(c.settled).toEqual([]);
  });

  it("settles a run with its count when the window runs out", () => {
    const c = counter();
    c.press("one");
    c.advance(WINDOW);
    expect(c.settled).toEqual(["one x1"]);
    c.press("two");
    c.advance(800);
    c.press();
    c.advance(WINDOW);
    expect(c.settled).toEqual(["one x1", "two x2"]);
  });

  it("starts a new run for a press after the window, whatever was read as the first", () => {
    const c = counter();
    c.press("early");
    c.advance(WINDOW + 1);
    expect(c.press("late")).toEqual({ count: 1, first: "late" });
    expect(c.settled).toEqual(["early x1"]);
  });

  it("settles an overdue run before a late press starts the next, if its timer has not fired", () => {
    const c = counter();
    c.press("early");
    expect(c.pressAt(WINDOW + 500, "late")).toEqual({ count: 1, first: "late" });
    expect(c.settled).toEqual(["early x1"]);
  });

  it("opens no window for a press nothing more can build on", () => {
    const c = counter();
    expect(c.press("alone", 1)).toEqual({ count: 1, first: "alone" });
    expect(c.pending()).toBe(0);
    c.advance(500);
    expect(c.press("next", 1)).toEqual({ count: 1, first: "next" });
  });

  it("ignores a press reported twice, at any point in a run", () => {
    const c = counter();
    c.press("first");
    c.advance(PRESS_ECHO_MS - 1);
    expect(c.press()).toBeNull();
    c.advance(700);
    expect(c.press()).toEqual({ count: 2, first: "first" });
    c.advance(100);
    expect(c.press()).toBeNull();
    c.advance(WINDOW);
    expect(c.settled).toEqual(["first x2"]);
  });

  it("forgets a run on reset without settling it", () => {
    const c = counter();
    c.press("dropped");
    c.reset();
    c.advance(WINDOW * 2);
    expect(c.settled).toEqual([]);
    expect(c.press("next")).toEqual({ count: 1, first: "next" });
  });
});
