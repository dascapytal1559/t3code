import { RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type BackgroundThreadMemory,
  type BackgroundThreadSnapshot,
  isAnnouncedThread,
  nextBackgroundThreadAnnouncement,
} from "./backgroundThreadAnnouncement";

const firstRun = RunId.make("run-1");
const secondRun = RunId.make("run-2");

function thread(
  key: string,
  title: string,
  state: Partial<Omit<BackgroundThreadSnapshot, "key" | "title">> = {},
): BackgroundThreadSnapshot {
  return {
    key,
    title,
    request: null,
    requestId: null,
    runId: firstRun,
    runStatus: "running",
    activeRunId: null,
    snoozed: false,
    endsQuietly: false,
    ...state,
  };
}
const login = (state?: Partial<BackgroundThreadSnapshot>) =>
  thread("env:login", "Fix login redirect", state);
const docs = (state?: Partial<BackgroundThreadSnapshot>) =>
  thread("env:docs", "Update docs", state);

function speak(
  frames: ReadonlyArray<{
    readonly threads: ReadonlyArray<BackgroundThreadSnapshot>;
    readonly open?: string;
  }>,
) {
  let memory: BackgroundThreadMemory = new Map();
  const spoken: string[] = [];
  for (const frame of frames) {
    const result = nextBackgroundThreadAnnouncement(memory, frame.threads, frame.open ?? null);
    memory = result.memory;
    if (result.announcement !== null) spoken.push(result.announcement);
  }
  return spoken;
}

describe("nextBackgroundThreadAnnouncement", () => {
  it("names the thread with the same words the open thread uses", () => {
    expect(
      speak([
        { threads: [login()] },
        { threads: [login({ request: "approval" })] },
        { threads: [login()] },
        { threads: [login({ request: "input" })] },
        { threads: [login({ runStatus: "completed" })] },
        { threads: [login({ runId: secondRun, runStatus: "failed" })] },
        { threads: [login({ runId: RunId.make("run-3"), runStatus: "interrupted" })] },
      ]),
    ).toEqual([
      "Needs approval: Fix login redirect",
      "Needs your input: Fix login redirect",
      "Done: Fix login redirect",
      "Failed: Fix login redirect",
      "Stopped: Fix login redirect",
    ]);
  });

  it("announces each run's ending once", () => {
    expect(
      speak([
        { threads: [login()] },
        { threads: [login({ runStatus: "completed" })] },
        // Marking the thread unread or renaming it changes nothing about the run.
        { threads: [login({ runStatus: "completed", title: "Fix the login redirect" })] },
        // The next run can finish between two updates, so it never looks busy here.
        { threads: [login({ runId: secondRun, runStatus: "completed" })] },
        { threads: [login({ runId: RunId.make("run-3"), runStatus: "rolled_back" })] },
      ]),
    ).toEqual(["Done: Fix login redirect", "Done: Fix login redirect"]);
  });

  it("stays quiet for threads it sees for the first time, like on launch or reconnect", () => {
    expect(
      speak([
        { threads: [login({ runStatus: "completed" }), docs({ request: "approval" })] },
        { threads: [login({ runStatus: "completed" }), docs({ request: "approval" })] },
        // The environment drops out while it resyncs, then comes back changed.
        { threads: [] },
        {
          threads: [
            login({ runId: secondRun, runStatus: "failed" }),
            docs({ runStatus: "completed" }),
          ],
        },
      ]),
    ).toEqual([]);
  });

  it("doesn't announce a stopped run or a coordinator's supervision run ending", () => {
    expect(
      speak([
        { threads: [login({ endsQuietly: true })] },
        { threads: [login({ endsQuietly: true, runStatus: "completed" })] },
        { threads: [login({ endsQuietly: true, request: "input" })] },
      ]),
    ).toEqual(["Needs your input: Fix login redirect"]);
  });
});

describe("isAnnouncedThread", () => {
  const lineage = {
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: ThreadId.make("t"),
  };
  const parent = ThreadId.make("thread:parent");
  it.each([
    ["a top-level thread", { archivedAt: null, lineage }, true],
    ["an archived thread", { archivedAt: "2026-01-01T00:00:00.000Z", lineage }, false],
    ["a crew worker", { archivedAt: null, lineage, crewOf: parent }, false],
    [
      "a side chat",
      {
        archivedAt: null,
        lineage: {
          ...lineage,
          parentThreadId: parent,
          relationshipToParent: "fork",
          sideChat: true,
        },
      },
      false,
    ],
  ] as const)("for %s", (_name, thread, expected) => {
    expect(isAnnouncedThread(thread)).toBe(expected);
  });
});
