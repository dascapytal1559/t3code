import { describe, expect, it } from "@effect/vitest";

import { phaseAlert, runEndAlert } from "./phoneAlerts.ts";

describe("phaseAlert", () => {
  it.each([
    // Off for threads nobody marked, until the setting widens it.
    [{ previous: "running", next: "waiting_for_input", marked: false, stateAlerts: false }, null],
    [
      { previous: "running", next: "waiting_for_input", marked: true, stateAlerts: false },
      "attention",
    ],
    [
      { previous: undefined, next: "waiting_for_approval", marked: true, stateAlerts: false },
      "attention",
    ],
    [
      {
        previous: "waiting_for_input",
        next: "waiting_for_approval",
        marked: true,
        stateAlerts: false,
      },
      null,
    ],
    [{ previous: "running", next: "completed", marked: false, stateAlerts: true }, "ending"],
    [{ previous: "running", next: "failed", marked: false, stateAlerts: true }, "ending"],
    // An ending the server did not watch is a replay, not news.
    [{ previous: undefined, next: "completed", marked: false, stateAlerts: true }, null],
    [{ previous: "completed", next: "failed", marked: false, stateAlerts: true }, null],
    // A marked thread's endings carry its reply, from its runs.
    [{ previous: "running", next: "completed", marked: true, stateAlerts: true }, null],
  ] as const)("%o raises %s", (input, expected) => {
    expect(phaseAlert(input)).toBe(expected);
  });
});

describe("runEndAlert", () => {
  const ended = (status: "completed" | "failed" | "interrupted", reply: string | null) =>
    runEndAlert({ run: { status }, reply, sessionRotation: false });

  it("pushes the reply as plain text", () => {
    expect(ended("completed", "## Done\n\nTests **pass**.")).toEqual({ body: "Done\nTests pass." });
  });

  it("keeps a code-only reply as written", () => {
    expect(ended("completed", "```sh\nls\n```")).toEqual({ body: "```sh\nls\n```" });
  });

  it("reports a failure and stays quiet for a stopped run or a new-session note", () => {
    expect(ended("failed", null)).toEqual({ body: "The run failed." });
    expect(ended("interrupted", "Partial")).toBeNull();
    expect(
      runEndAlert({ run: { status: "completed" }, reply: "Hi", sessionRotation: true }),
    ).toBeNull();
  });
});
