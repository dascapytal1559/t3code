import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { createInboxReturnTracker } from "@t3tools/client-runtime/state/thread-inbox";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { planPinnedReorder } from "@t3tools/client-runtime/state/thread-sort";
import {
  createPendingThreadOrder,
  createThreadMovePlanner,
  threadOrderAfterMove,
  threadDropLifecycle,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze, resolveSnoozePresets } from "@t3tools/client-runtime/state/thread-settled";
import {
  CommandId,
  EnvironmentId,
  INDEFINITE_SNOOZE_UNTIL,
  MessageId,
  OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { describe, expect, it, vi } from "vite-plus/test";

import { m } from "../../i18n/messages";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { makeRawThreadShell, makeThreadShellFixture } from "../../test-fixtures";
import { threadJumpTarget } from "../keyboard/threadKeyboardShortcuts";
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  getThreadListV2OrderedSection,
  layoutThreadListV2RowMenuActions,
  resolveThreadListV2CardHeading,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SwipeAction,
  resolveThreadListV2SnoozePresets,
  resolveThreadListV2SnoozePresetsByEnvironment,
  resolveThreadListV2RowStatus,
  resolveThreadListV2Status,
  resolveThreadListV2WokeAt,
  countThreadListV2CrewStates,
  resolveThreadListV2Agents,
  resolveThreadListV2CrewState,
  resolveThreadListV2CoordinatorCrew,
  resolveThreadListV2WorkerRank,
  resolveThreadListV2RowMoves,
  threadListV2ListItemsAreEqual,
  threadListV2RowAccessibilityLabel,
  threadHasUnseenCompletion,
  type ThreadListV2ListItem,
  type ThreadListV2RowMoves,
} from "./threadListV2";

const environmentId = EnvironmentId.make("environment-1");
const decodeThreadShell = Schema.decodeUnknownSync(OrchestrationV2ThreadShell);

function makeThread(
  input: Partial<EnvironmentThreadShell> & Pick<EnvironmentThreadShell, "id" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    environmentId,
    ...input,
  });
}

const NOW = "2026-06-02T00:00:00.000Z";

describe("resolveThreadListV2SnoozeMenuSelection", () => {
  it("recomputes the environment's presets instead of using old timestamps", () => {
    const presets = [{ kind: "after", minutes: 360 }] as const;
    const displayedPresets = resolveSnoozePresets(new Date(2026, 4, 8, 10), { presets });
    const selectedAt = new Date(2026, 4, 8, 10, 30);
    const selection = resolveThreadListV2SnoozeMenuSelection({
      event: "snooze:after:360",
      displayedPresets,
      now: selectedAt,
      presets,
    });

    expect(selection._tag).toBe("selected");
    if (selection._tag === "selected") {
      expect(selection.preset.snoozedUntil).toBe(
        new Date(selectedAt.getTime() + 6 * 60 * 60 * 1_000).toISOString(),
      );
    }
  });
});

describe("resolveThreadListV2SnoozePresets", () => {
  it("reads preset times from the list minute, not the clock at first render", () => {
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.useFakeTimers({ now: new Date(2026, 4, 8, 10) });
    const laterMinute = new Date(2026, 4, 8, 19, 15).toISOString();

    const presets = resolveThreadListV2SnoozePresets({
      secondary: "snooze",
      now: laterMinute,
      presets: undefined,
    });

    expect(presets.find((preset) => preset.id === "after:60")?.snoozedUntil).toBe(
      new Date(2026, 4, 8, 20, 15).toISOString(),
    );
    // The evening preset is gone by 19:15; a reading from 10:00 would still offer it.
    expect(presets.map((preset) => preset.id)).not.toContain("at:today:18:00");
  });
});

describe("resolveThreadListV2SnoozePresetsByEnvironment", () => {
  it("shares default presets and keeps custom settings and wake times per environment", () => {
    const otherDefault = EnvironmentId.make("environment-2");
    const custom = EnvironmentId.make("environment-3");
    const settings = new Map([
      [environmentId, undefined],
      [otherDefault, undefined],
      [custom, [{ kind: "after", minutes: 360 }] as const],
    ]);

    const presets = resolveThreadListV2SnoozePresetsByEnvironment(settings, NOW, m, "en");
    expect(presets.get(environmentId)).toBe(presets.get(otherDefault));
    // Fork: Park leads every snooze menu.
    expect(presets.get(custom)?.map(({ id }) => id)).toEqual(["indefinite", "after:360"]);
    expect(presets.get(custom)?.[1]?.snoozedUntil).toBe("2026-06-02T06:00:00.000Z");
  });
});

describe("layoutThreadListV2RowMenuActions", () => {
  const actions = (...ids: string[]): MenuAction[] => ids.map((id) => ({ id, title: id }));
  const leafIds = (items: readonly MenuAction[]): string[] =>
    items.flatMap((item) => (item.subactions ? leafIds(item.subactions) : [item.id!]));

  it("keeps every action once while nesting iOS secondary actions under More", () => {
    const full = {
      direct: actions("new-thread-on-branch", "copy-thread", "copy-thread-id", "snooze"),
      reorder: actions("arrange", "move-up", "move-down"),
      pin: actions("unpin"),
      secondary: actions("rename", "regenerate-title", "turn-into-project", "archive", "delete"),
    };
    const flat = layoutThreadListV2RowMenuActions({ ...full, nested: false });
    const nested = layoutThreadListV2RowMenuActions({ ...full, nested: true });

    expect(flat.map((action) => action.id)).toEqual(
      [...full.direct, ...full.reorder, ...full.pin, ...full.secondary].map((action) => action.id),
    );
    expect(nested.map((action) => action.id)).toEqual([
      "new-thread-on-branch",
      "copy-thread",
      "copy-thread-id",
      "snooze",
      "unpin",
      "more",
    ]);
    expect(nested.at(-1)?.subactions?.map((action) => action.id)).toEqual([
      "arrange-menu",
      "rename",
      "regenerate-title",
      "turn-into-project",
      "archive",
      "delete",
    ]);
    expect(leafIds(nested).toSorted()).toEqual(leafIds(flat).toSorted());

    // Slim rows only offer "Arrange threads…", which needs no submenu of its own.
    const slim = layoutThreadListV2RowMenuActions({
      ...full,
      reorder: actions("arrange"),
      nested: true,
    });
    expect(slim.at(-1)?.subactions?.[0]?.id).toBe("arrange");
  });
});

describe("resolveThreadListV2Status", () => {
  it.each(["preparing", "queued", "starting", "running", "waiting"] as const)(
    "qualifies a cached %s runtime while reconnecting",
    (status) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          status,
          activeRunId: RunId.make("run-disconnected"),
          latestRunId: RunId.make("run-disconnected"),
        }),
      );
      expect(resolveThreadListV2Status({ ...thread, connectionPhase: "reconnecting" })).toBe(
        "reconnecting",
      );
    },
  );

  it.each(["failed", "completed", "cancelled", "interrupted"] as const)(
    "preserves a cached %s outcome while disconnected",
    (status) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          status,
          latestRunId: RunId.make("run-ended"),
          latestRunCompletedAt: DateTime.makeUnsafe(NOW),
          lastVisitedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
        }),
      );
      const disconnected = { ...thread, connectionPhase: "reconnecting" as const };
      expect(resolveThreadListV2Status(disconnected)).toBe(
        status === "failed" ? "failed" : "ready",
      );
      expect(threadHasUnseenCompletion(disconnected)).toBe(threadHasUnseenCompletion(thread));
    },
  );

  it.each([
    ["connecting", "connecting"],
    ["reconnecting", "reconnecting"],
    ["offline", "offline"],
    ["error", "offline"],
    ["unsupported", "offline"],
    ["available", "offline"],
    ["connected", "working"],
    [undefined, "working"],
  ] as const)(
    "presents cached running work with connection phase %s",
    (connectionPhase, expected) => {
      const thread = makeThread({
        id: ThreadId.make("disconnected"),
        title: "Disconnected",
        runtime: {
          status: "running",
          activeRunId: RunId.make("run-disconnected"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          updatedAt: NOW,
        },
        connectionPhase,
      });
      expect(resolveThreadListV2Status(thread)).toBe(expected);
      expect(resolveThreadListV2Status({ ...thread, hasPendingApprovals: true })).toBe("approval");
      expect(resolveThreadListV2Status({ ...thread, hasPendingUserInput: true })).toBe("input");
    },
  );

  it("presents decoded thread waits as Waiting while preserving requests and older servers", () => {
    const raw = makeRawThreadShell({
      status: "running",
      activeRunId: RunId.make("run-wait"),
      latestRunId: RunId.make("run-wait"),
    });
    const present = (shell: unknown) => presentThreadShell(environmentId, decodeThreadShell(shell));

    expect(resolveThreadListV2Status(present(raw))).toBe("working");
    const blocked = present({ ...raw, blockedOnThreadWait: true });
    expect(
      resolveThreadListV2Status({
        ...blocked,
        hasPendingApprovals: true,
        hasPendingUserInput: true,
      }),
    ).toBe("approval");
    expect(resolveThreadListV2Status({ ...blocked, hasPendingUserInput: true })).toBe("input");
    expect(resolveThreadListV2Status(blocked)).toBe("waiting");
    expect(resolveThreadListV2Status(present({ ...raw, blockedOnThreadWait: false }))).toBe(
      "working",
    );
  });

  it("settles a failure the user opened to ready in the row, keeping the raw status", () => {
    const failed = presentThreadShell(
      environmentId,
      makeRawThreadShell({
        status: "failed",
        latestRunId: RunId.make("run-failed"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
        lastVisitedAt: DateTime.makeUnsafe(NOW),
      }),
    );

    expect(resolveThreadListV2Status(failed)).toBe("failed");
    expect(resolveThreadListV2RowStatus(failed)).toBe("ready");
    expect(resolveThreadListV2RowStatus({ ...failed, lastVisitedAt: null })).toBe("failed");
  });

  it("shows a waiting guest message as Request, after the agent's own requests", () => {
    const thread = presentThreadShell(
      environmentId,
      decodeThreadShell(makeRawThreadShell({ status: "running" })),
    );
    const guest = { ...thread, pendingGuestMessageCount: 1 };

    expect(resolveThreadListV2Status(guest)).toBe("request");
    expect(resolveThreadListV2Status({ ...guest, hasPendingUserInput: true })).toBe("input");
    expect(resolveThreadListV2Status({ ...guest, hasPendingApprovals: true })).toBe("approval");
  });

  it.each([
    { roster: "dev server", task: { kind: "command" }, status: "ready" },
    { roster: "dev server watchdog", task: { kind: "monitor" }, status: "ready" },
    { roster: "awaited command", task: { kind: "command", awaited: true }, status: "waiting" },
    {
      roster: "crew worker's incidental monitor",
      task: { kind: "monitor" },
      crewOf: ThreadId.make("coordinator"),
      status: "ready",
    },
    {
      roster: "crew worker's command while FirstMate reads Testing",
      task: { kind: "command" },
      crewOf: ThreadId.make("coordinator"),
      statusLabel: "Testing",
      status: "ready",
    },
  ] as const)(
    "presents an unseen completion with a $roster roster as $status",
    ({ task, status, ...rest }) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          latestRunId: RunId.make("run-background-completion"),
          status: "completed",
          latestRunCompletedAt: DateTime.makeUnsafe(NOW),
          lastVisitedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
          pendingBackgroundTasks: [{ taskId: "background-work", ...task }],
          ...rest,
        }),
      );

      expect(resolveThreadListV2Status(thread)).toBe(status);
      expect(threadHasUnseenCompletion(thread)).toBe(true);
    },
  );

  it.each(["interrupted", "cancelled"] as const)(
    "does not present a %s run as an unseen completion",
    (status) => {
      const thread = presentThreadShell(
        environmentId,
        makeRawThreadShell({
          latestRunId: RunId.make("run-stopped"),
          status,
          latestRunCompletedAt: DateTime.makeUnsafe(NOW),
          lastVisitedAt: DateTime.makeUnsafe("2026-06-01T23:59:00.000Z"),
        }),
      );

      expect(threadHasUnseenCompletion(thread)).toBe(false);
    },
  );
});

describe("resolveThreadListV2CardHeading", () => {
  it("heads the card with the project's agent name and drops the project line", () => {
    expect(
      resolveThreadListV2CardHeading("Log today's run", {
        title: "rituals-agent",
        agentName: "Life log",
      }),
    ).toMatchObject({
      heading: "Life log",
      accessibleTitle: "Life log, Log today's run",
      projectDisplayName: null,
    });
  });

  it.each([
    ["no agent name", { title: "acme-app", agentName: null }, "acme-app"],
    ["an older server", { title: "acme-app" }, "acme-app"],
    ["no project", null, null],
  ] as const)("keeps the thread title and project line with %s", (_case, project, projectLine) => {
    expect(resolveThreadListV2CardHeading("Fix login", project)).toMatchObject({
      heading: "Fix login",
      accessibleTitle: "Fix login",
      projectDisplayName: projectLine,
    });
  });
});

describe("threadListV2RowAccessibilityLabel", () => {
  const row = {
    title: "Fix login",
    variant: "card",
    woke: false,
    statusLabel: undefined,
    timeLabel: "5m",
    snoozeWakeLabel: undefined,
    providerNameLabel: "Codex",
    hasQueuedMessages: false,
    regeneratingTitle: false,
  } as const;

  it("speaks the status or time the row shows beside its title", () => {
    expect(threadListV2RowAccessibilityLabel({ ...row, statusLabel: "Approval" })).toBe(
      "Fix login, Approval, Codex",
    );
    expect(threadListV2RowAccessibilityLabel(row)).toBe("Fix login, 5m, Codex");
    expect(threadListV2RowAccessibilityLabel({ ...row, woke: true, statusLabel: "Done" })).toBe(
      "Fix login, Woke, Codex",
    );
    expect(
      threadListV2RowAccessibilityLabel({
        ...row,
        variant: "slim",
        statusLabel: "Failed",
        snoozeWakeLabel: "in 2h",
      }),
    ).toBe("Fix login, in 2h, Codex");
    expect(
      threadListV2RowAccessibilityLabel({ ...row, statusLabel: "Working", providerNameLabel: "" }),
    ).toBe("Fix login, Working");
  });
});

describe("resolveThreadListV2SwipeAction", () => {
  it("offers snooze for a presented input request and moves it onto the snoozed shelf", () => {
    const raw = makeRawThreadShell({
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("question"),
        kind: "user_input",
        createdAt: DateTime.makeUnsafe(NOW),
      },
    });
    const thread = presentThreadShell(environmentId, raw);
    expect(thread.pendingUserInputAt).toBe(NOW);
    expect(
      resolveThreadListV2SwipeAction({
        snoozeSupported: true,
        snoozable: canSnooze(thread, { now: NOW }),
      }),
    ).toBe("snooze");

    const layout = buildThreadListV2Items({
      threads: [{ ...thread, snoozedAt: NOW, snoozedUntil: "2026-06-03T00:00:00.000Z" }],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      scheduledShelfExpanded: true,
      snoozeEnvironmentIds: new Set([environmentId]),
    });
    expect(layout.scheduledCount).toBe(1);
  });

  it("offers Wake on a snoozed row and nothing on a row that cannot snooze", () => {
    expect(
      resolveThreadListV2SwipeAction({ snoozeSupported: true, snoozable: true, snoozed: true }),
    ).toBe("unsnooze");
    expect(resolveThreadListV2SwipeAction({ snoozeSupported: true, snoozable: false })).toBeNull();
    expect(resolveThreadListV2SwipeAction({ snoozeSupported: false, snoozable: true })).toBeNull();
  });
});

describe("search lists ranked matches", () => {
  const matchKey = (id: string) =>
    threadSearchMatchKey({ environmentId, threadId: ThreadId.make(id) });

  it("lists matches by rank across shelves, then threads listed for their messages", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("notes"), title: "Deploy notes" }),
        makeThread({ id: ThreadId.make("mentioned"), title: "Weekly notes" }),
        makeThread({ id: ThreadId.make("exact"), title: "Deploy", settledOverride: "settled" }),
      ],
      environmentId: null,
      searchQuery: "deploy",
      matchedThreadKeys: new Set([matchKey("mentioned"), matchKey("notes")]),
      now: NOW,
    });
    // A settled mark no longer changes how a match lists.
    expect(layout.items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["exact", "card"],
      ["notes", "card"],
      ["mentioned", "card"],
    ]);
    expect([...layout.contentOnlyThreadKeys]).toEqual([matchKey("mentioned")]);
  });
});

describe("getThreadListV2OrderedSection", () => {
  it("uses each saved order, lists settled rows, and excludes snoozed and archived rows", () => {
    const threads = [
      makeThread({ id: ThreadId.make("active-later"), title: "Later", activeOrderKey: "t" }),
      makeThread({ id: ThreadId.make("active-first"), title: "First", activeOrderKey: "f" }),
      makeThread({ id: ThreadId.make("active-new"), title: "New" }),
      makeThread({
        id: ThreadId.make("pinned-later"),
        title: "Pinned later",
        pinnedAt: NOW,
        pinOrderKey: "t",
        activeOrderKey: "f",
      }),
      makeThread({
        id: ThreadId.make("pinned-first"),
        title: "Pinned first",
        pinnedAt: NOW,
        pinOrderKey: "f",
        activeOrderKey: "t",
      }),
      makeThread({ id: ThreadId.make("settled"), title: "Settled", settledOverride: "settled" }),
      makeThread({ id: ThreadId.make("archived"), title: "Archived", archivedAt: NOW }),
      makeThread({
        id: ThreadId.make("snoozed"),
        title: "Snoozed",
        snoozedUntil: "2026-06-03T10:00:00.000Z",
        snoozedAt: NOW,
      }),
      makeThread({
        id: ThreadId.make("pinned-snoozed"),
        title: "Pinned snoozed",
        pinnedAt: NOW,
        snoozedUntil: "2026-06-03T10:00:00.000Z",
        snoozedAt: NOW,
      }),
    ];
    expect(
      getThreadListV2OrderedSection({ threads, section: "active", now: NOW }).map(
        (thread) => thread.id,
      ),
    ).toEqual(["active-new", "settled", "active-first", "active-later"]);
    expect(
      getThreadListV2OrderedSection({ threads, section: "pinned", now: NOW }).map(
        (thread) => thread.id,
      ),
    ).toEqual(["pinned-first", "pinned-later"]);
  });
});

describe("buildThreadListV2Items", () => {
  it("hides snoozed threads and counts them — visibility parity with web", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("snoozed"),
          title: "Snoozed",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("woken"),
          title: "Woken",
          snoozedUntil: "2026-06-01T18:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["active", "woken"]);
    expect(layout.scheduledCount).toBe(1);
  });

  it("keeps a settled pinned thread in the pinned block", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("pinned-settled"),
          title: "Pinned while settled",
          pinnedAt: "2026-06-01T12:00:00.000Z",
          settledOverride: "settled",
          settledAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["pinned-settled", "active"]);
    expect(layout.items.map((item) => item.pinned)).toEqual([true, false]);
  });

  it("snooze hides a pinned thread and wake restores it to the pinned block", () => {
    const snoozedInput = {
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("pinned-snoozed"),
          title: "Pinned and snoozed",
          pinnedAt: "2026-06-01T12:00:00.000Z",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T11:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
    };

    const whileSnoozed = buildThreadListV2Items({ ...snoozedInput, now: NOW });
    expect(whileSnoozed.items.map((item) => item.thread.id)).toEqual(["active"]);
    expect(whileSnoozed.scheduledCount).toBe(1);

    const afterWake = buildThreadListV2Items({ ...snoozedInput, now: "2026-06-03T10:00:00.000Z" });
    expect(afterWake.items.map((item) => item.thread.id)).toEqual(["pinned-snoozed", "active"]);
    expect(afterWake.items[0]?.pinned).toBe(true);
    expect(afterWake.scheduledCount).toBe(0);
  });

  it("builds snoozed rows after active ones, settled among them, when the shelf is expanded", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("settled"),
          title: "Settled",
          settledOverride: "settled",
          settledAt: NOW,
        }),
        makeThread({
          id: ThreadId.make("later"),
          title: "Wakes later",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("sooner"),
          title: "Wakes sooner",
          snoozedUntil: "2026-06-02T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      scheduledShelfExpanded: true,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual([
      "active",
      "settled",
      "sooner",
      "later",
    ]);
    expect(layout.items.map((item) => item.snoozed)).toEqual([false, false, true, true]);
    expect(layout.scheduledShelfHeaderIndex).toBe(2);
    expect(layout.scheduledCount).toBe(2);
  });

  // Fork: a snooze with no wake time is Parked; one with a wake time is Scheduled.
  it("splits snoozed threads into Scheduled, soonest wake first, then Parked", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("parked"),
          title: "Parked",
          snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("later"),
          title: "Wakes later",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("sooner"),
          title: "Wakes sooner",
          snoozedUntil: "2026-06-02T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("woken"),
          title: "Woken",
          snoozedUntil: "2026-06-01T18:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      scheduledShelfExpanded: true,
      parkedShelfExpanded: true,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual([
      "active",
      "woken",
      "sooner",
      "later",
      "parked",
    ]);
    expect(layout.scheduledShelfHeaderIndex).toBe(2);
    expect(layout.scheduledCount).toBe(2);
    expect(layout.parkedShelfHeaderIndex).toBe(4);
    expect(layout.parkedCount).toBe(1);
    expect(
      buildThreadListV2ListItems({
        items: layout.items,
        pendingTasks: [],
        scheduledCount: layout.scheduledCount,
        scheduledShelfExpanded: true,
        scheduledShelfHeaderIndex: layout.scheduledShelfHeaderIndex,
        parkedCount: layout.parkedCount,
        parkedShelfExpanded: true,
        parkedShelfHeaderIndex: layout.parkedShelfHeaderIndex,
      }).map((item) => (item.type === "v2-thread" ? item.item.thread.id : item.type)),
    ).toEqual([
      "active",
      "woken",
      "v2-scheduled-shelf",
      "sooner",
      "later",
      "v2-parked-shelf",
      "parked",
    ]);
  });

  it("keeps the selected thread on a collapsed shelf", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({
          id: ThreadId.make("open"),
          title: "Open",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("other"),
          title: "Other",
          snoozedUntil: "2026-06-03T10:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      selectedThreadKey: `${environmentId}:open`,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["open"]);
    expect(layout.items[0]?.snoozed).toBe(true);
    expect(layout.scheduledCount).toBe(2);
  });

  it("keeps snoozed threads visible on environments without the snooze capability", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({
          id: ThreadId.make("snoozed"),
          title: "Snoozed",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
      ],
      environmentId: null,
      searchQuery: "",
      snoozeEnvironmentIds: new Set(),
      now: NOW,
    });

    expect(layout.items.map((item) => item.thread.id)).toEqual(["snoozed"]);
    expect(layout.scheduledCount).toBe(0);
  });

  it("lists threads with a settled mark as ordinary cards, with no Settled section", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "Active" }),
        makeThread({
          id: ThreadId.make("settled"),
          title: "Settled",
          settledOverride: "settled",
          settledAt: NOW,
        }),
        makeThread({
          id: ThreadId.make("settled-2"),
          title: "Settled 2",
          settledOverride: "settled",
          settledAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });

    expect(layout.items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["active", "card"],
      ["settled", "card"],
      ["settled-2", "card"],
    ]);
    expect(layout.items.map((item) => item.isLast)).toEqual([false, false, true]);
    expect(layout.items.map((item) => item.snoozed)).toEqual([false, false, false]);
    expect(layout.scheduledShelfHeaderIndex).toBeNull();
    expect(
      buildThreadListV2ListItems({ items: layout.items, pendingTasks: [] }).map(
        (item) => item.type,
      ),
    ).toEqual(["v2-thread", "v2-thread", "v2-thread"]);
  });

  it("filters a thread with a settled mark by search like any other", () => {
    const { items } = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("match"), title: "Fix login bug" }),
        makeThread({ id: ThreadId.make("miss"), title: "Greeting" }),
        makeThread({
          id: ThreadId.make("settled"),
          title: "Fix login again",
          settledOverride: "settled",
          settledAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "login",
      now: NOW,
    });

    expect(items.map((item) => [item.thread.id, item.variant])).toEqual([
      ["match", "card"],
      ["settled", "card"],
    ]);
  });

  it("forgives a typo even when a hidden thread matches the query exactly", () => {
    const { items } = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("visible"), title: "Restore drag handles" }),
        makeThread({ id: ThreadId.make("archived"), title: "Drga notes", archivedAt: NOW }),
      ],
      environmentId: null,
      searchQuery: "drga",
      now: NOW,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["visible"]);
  });

  it("scopes the flat list to every environment member of a logical project", () => {
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const projectId = ProjectId.make("project-1");
    const { items } = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("local"), projectId, title: "Local" }),
        makeThread({
          environmentId: remoteEnvironmentId,
          id: ThreadId.make("remote"),
          projectId,
          title: "Remote",
        }),
      ],
      environmentId: null,
      projectRefs: [
        { environmentId, projectId },
        { environmentId: remoteEnvironmentId, projectId },
      ],
      searchQuery: "",
      now: NOW,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["local", "remote"]);
  });
});

function makePendingTask(id: string): PendingNewTask {
  const creation = {
    projectId: ProjectId.make("project-1"),
    workspaceMode: "worktree" as const,
    branch: null,
    worktreePath: null,
  };
  return {
    kind: "pending",
    key: `pending-task:${id}`,
    environmentId,
    projectId: creation.projectId,
    projectTitle: undefined,
    projectCwd: undefined,
    branch: null,
    title: id,
    createdAt: NOW,
    message: {
      environmentId,
      threadId: ThreadId.make(`thread-${id}`),
      messageId: MessageId.make(id),
      commandId: CommandId.make(`command-${id}`),
      text: id,
      attachments: [],
      createdAt: NOW,
      creation,
    },
    creation,
  };
}

describe("buildThreadListV2ListItems", () => {
  const layout = buildThreadListV2Items({
    threads: [
      makeThread({ id: ThreadId.make("active"), title: "active" }),
      makeThread({
        id: ThreadId.make("settled"),
        title: "settled",
        settledOverride: "settled",
        settledAt: NOW,
      }),
    ],
    environmentId: null,
    searchQuery: "",
    now: NOW,
  });

  it("leads the list with unsent drafts and queued tasks, preserving section dividers", () => {
    const items = buildThreadListV2ListItems({
      items: layout.items,
      pendingTasks: [
        {
          kind: "draft",
          key: "draft-task:new-task:unsent",
          environmentId,
          projectId: ProjectId.make("project-1"),
          projectTitle: undefined,
          projectCwd: undefined,
          title: "unsent",
          createdAt: NOW,
          draftKey: "new-task:unsent",
          draft: {
            text: "unsent",
            attachments: [],
            project: { environmentId, projectId: ProjectId.make("project-1"), createdAt: NOW },
          },
        },
        makePendingTask("queued-1"),
        makePendingTask("queued-2"),
      ],
    });

    expect(
      items.map((item) =>
        item.type === "v2-pending"
          ? item.pendingTask.title
          : item.type === "v2-thread"
            ? item.item.thread.id
            : item.type,
      ),
    ).toEqual(["unsent", "queued-1", "queued-2", "active", "settled"]);
    expect(threadJumpTarget(items, "thread.jump.1")).toMatchObject({
      pendingTask: { draftKey: "new-task:unsent" },
    });
    expect(
      items.flatMap((item) => (item.type === "v2-pending" ? [item.showPendingDivider] : [])),
    ).toEqual([true, false, false]);
    expect(
      items.map((item) =>
        item.type === "v2-thread" || item.type === "v2-pending" ? item.showTrailingDivider : null,
      ),
    ).toEqual([true, true, true, true, false]);
  });

  it("places queued tasks above active rows and a collapsed snoozed shelf", () => {
    const snoozedLayout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "active" }),
        makeThread({
          id: ThreadId.make("snoozed"),
          title: "snoozed",
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("settled"),
          title: "settled",
          settledOverride: "settled",
          settledAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });
    const items = buildThreadListV2ListItems({
      items: snoozedLayout.items,
      pendingTasks: [makePendingTask("queued")],
      scheduledCount: snoozedLayout.scheduledCount,
      scheduledShelfExpanded: false,
      scheduledShelfHeaderIndex: snoozedLayout.scheduledShelfHeaderIndex,
    });

    expect(items.map((item) => item.type)).toEqual([
      "v2-pending",
      "v2-thread",
      "v2-thread",
      "v2-scheduled-shelf",
    ]);
    expect(threadJumpTarget(items, "thread.jump.1")).toMatchObject({
      type: "v2-pending",
      pendingTask: { key: "pending-task:queued" },
    });
    expect(threadJumpTarget(items, "thread.jump.2")).toMatchObject({
      item: { thread: { id: "active" } },
    });
    expect(threadJumpTarget(items, "thread.jump.3")).toMatchObject({
      item: { thread: { id: "settled" } },
    });
    expect(threadJumpTarget(items, "thread.jump.4")).toBeNull();
  });
});

describe("pending mobile thread moves", () => {
  function fixture(section: "active" | "pinned" = "active") {
    const rows = ["a", "b", "c"].map((id, index) =>
      makeThread({
        id: ThreadId.make(id),
        title: id === "a" ? "hidden" : "match",
        createdAt: `2026-06-01T0${3 - index}:00:00.000Z`,
        pinnedAt: section === "pinned" ? `2026-06-01T0${3 - index}:00:00.000Z` : null,
      }),
    );
    const ordered = getThreadListV2OrderedSection({ threads: rows, section, now: NOW });
    const orderedIds = ordered.map((row) => `${row.environmentId}:${row.id}`);
    const movedId = orderedIds[2]!;
    const assignments = planPinnedReorder({
      orderedIds: orderedIds.toSpliced(2, 1).toSpliced(1, 0, movedId),
      keysById: new Map(orderedIds.map((id) => [id, null])),
      movedId,
    })!;
    const pending = createPendingThreadOrder({
      section,
      ordered,
      movedId,
      direction: "up",
      assignments,
    });
    const update = (current: EnvironmentThreadShell[], assignment: (typeof assignments)[number]) =>
      current.map((row) =>
        `${row.environmentId}:${row.id}` === assignment.id
          ? {
              ...row,
              [section === "pinned" ? "pinOrderKey" : "activeOrderKey"]: assignment.orderKey,
            }
          : row,
      );
    return { rows, assignments, pending, update };
  }

  function layout(
    rows: EnvironmentThreadShell[],
    pendingOrder: PendingThreadOrder | null,
    searchQuery = "",
  ) {
    return buildThreadListV2Items({
      threads: rows,
      pendingOrder,
      environmentId: null,
      searchQuery,
      now: NOW,
    }).items.map((item) => item.thread.id);
  }

  it.each(["active", "pinned"] as const)(
    "holds %s order through every intermediate key upsert",
    (section) => {
      const { rows, assignments, pending, update } = fixture(section);
      let current = rows;
      let hold: PendingThreadOrder | null = pending;
      const desired = pending.orderedIds.map((id) => id.split(":")[1]);
      expect(layout(current, hold)).toEqual(desired);
      for (const assignment of assignments) {
        current = update(current, assignment);
        hold = reconcilePendingThreadOrder(
          hold!,
          getThreadListV2OrderedSection({ threads: current, section, now: NOW }),
        );
        expect(hold).not.toBeNull();
        expect(layout(current, hold)).toEqual(desired);
      }
      expect(reconcilePendingThreadOrder({ ...hold!, commandsComplete: true }, current)).toBeNull();
      expect(layout(current, null)).toEqual(desired);
    },
  );

  it("keeps the action guard pending when receipts precede canonical shells", () => {
    const { rows, assignments, pending, update } = fixture();
    let hold: PendingThreadOrder | null = { ...pending, commandsComplete: true };
    let current = rows;
    expect(reconcilePendingThreadOrder(hold, current)).toBe(hold);
    for (const [index, assignment] of assignments.entries()) {
      current = update(current, assignment);
      hold = reconcilePendingThreadOrder(hold!, current);
      expect(hold === null).toBe(index === assignments.length - 1);
      expect(layout(current, hold)).toEqual(["a", "c", "b"]);
    }
  });

  it("releases for real section membership and foreign key changes", () => {
    const { rows, pending } = fixture();
    expect(reconcilePendingThreadOrder(pending, rows.slice(1))).toBeNull();
    const newRow = makeThread({ id: ThreadId.make("new"), title: "new" });
    expect(reconcilePendingThreadOrder(pending, [...rows, newRow])).toBeNull();
    expect(
      reconcilePendingThreadOrder(
        pending,
        rows.map((row, index) => (index === 0 ? { ...row, activeOrderKey: "zz" } : row)),
      ),
    ).toBeNull();
    const snoozed = rows.map((row, index) =>
      index === 0 ? { ...row, snoozedAt: NOW, snoozedUntil: "2099-01-01T00:00:00.000Z" } : row,
    );
    expect(layout(snoozed, pending)).toEqual(layout(snoozed, null));
  });

  it("does not hide a concurrent return to a previously confirmed key", () => {
    const { rows, assignments, pending, update } = fixture();
    const confirmed = reconcilePendingThreadOrder(pending, update(rows, assignments[0]!))!;
    expect(reconcilePendingThreadOrder(confirmed, rows)).toBeNull();
  });

  it("preserves the hold for activity but releases for a reopened sort anchor", () => {
    const { rows, pending } = fixture();
    expect(
      reconcilePendingThreadOrder(
        pending,
        rows.map((row) => ({ ...row, updatedAt: NOW })),
      ),
    ).toBe(pending);
    expect(
      reconcilePendingThreadOrder(
        pending,
        rows.map((row, index) => (index === 0 ? { ...row, unsettledAt: NOW } : row)),
      ),
    ).toBeNull();
  });
});

describe("mobile move availability", () => {
  const oldEnvironment = EnvironmentId.make("older-server");
  function rows(section: "active" | "pinned", keys: readonly (string | null)[]) {
    return keys.map((key, index) =>
      makeThread({
        id: ThreadId.make(`move-${index}`),
        title: `Move ${index}`,
        environmentId: index === 1 ? oldEnvironment : environmentId,
        activeOrderKey: section === "active" ? key : null,
        pinOrderKey: section === "pinned" ? key : null,
        pinnedAt: section === "pinned" ? NOW : null,
      }),
    );
  }

  it.each(["active", "pinned"] as const)(
    "keeps unsupported keyed %s neighbors as usable anchors",
    (section) => {
      const ordered = rows(section, ["bb", "dd", "ff"]);
      const plan = createThreadMovePlanner({
        ordered,
        section,
        reorderableEnvironmentIds: new Set([environmentId]),
      });
      const assignments = plan(`${environmentId}:move-0`, "down");
      expect(assignments).toHaveLength(1);
      expect(assignments![0]!.id).toBe(`${environmentId}:move-0`);
      expect(assignments![0]!.orderKey > "dd").toBe(true);
      expect(assignments![0]!.orderKey < "ff").toBe(true);
      expect(plan(`${oldEnvironment}:move-1`, "up")).toBeNull();
      expect(plan(`${environmentId}:move-0`, "up")).toBeNull();
    },
  );

  it.each(["active", "pinned"] as const)(
    "disables %s moves requiring unsupported keyless materialization",
    (section) => {
      const ordered = rows(section, [null, null, null]);
      const plan = createThreadMovePlanner({
        ordered,
        section,
        reorderableEnvironmentIds: new Set([environmentId]),
      });
      expect(plan(`${environmentId}:move-0`, "down")).toBeNull();
      expect(plan(`${environmentId}:move-2`, "up")).toBeNull();
      const supported = createThreadMovePlanner({
        ordered,
        section,
        reorderableEnvironmentIds: new Set([environmentId, oldEnvironment]),
      });
      expect(supported(`${environmentId}:move-0`, "down")).toHaveLength(3);
    },
  );

  it.each(["active", "pinned"] as const)(
    "reserves snoozed %s keys when moving visible rows",
    (section) => {
      const ordered = rows(section, ["bb", "dd", "ff"]);
      const input = { ordered, section, reorderableEnvironmentIds: new Set([environmentId]) };
      const collision = createThreadMovePlanner(input)(`${environmentId}:move-0`, "down")![0]!
        .orderKey;
      const hidden = {
        ...ordered[0]!,
        id: ThreadId.make("snoozed"),
        snoozedAt: NOW,
        snoozedUntil: "2099-01-01T00:00:00.000Z",
        pinOrderKey: section === "pinned" ? collision : null,
        activeOrderKey: section === "active" ? collision : null,
      };
      const assignments = createThreadMovePlanner({ ...input, allThreads: [...ordered, hidden] })(
        `${environmentId}:move-0`,
        "down",
      );
      expect(assignments).toHaveLength(1);
      expect(assignments![0]!.orderKey).not.toBe(collision);
      expect(assignments![0]!.orderKey > "dd" && assignments![0]!.orderKey < "ff").toBe(true);
    },
  );
});

describe("thread drag destinations", () => {
  it("moves across multiple rows while keeping hidden anchors in place", () => {
    expect(
      threadOrderAfterMove(["a", "hidden", "b", "c"], "c", {
        targetId: "a",
        placement: "before",
      }),
    ).toEqual(["c", "a", "hidden", "b"]);
    expect(
      threadOrderAfterMove(["a", "hidden", "b", "c"], "a", {
        targetId: "b",
        placement: "after",
      }),
    ).toEqual(["hidden", "b", "a", "c"]);
  });

  it.each(["active", "pinned"] as const)(
    "persists a dropped %s row and holds its order until confirmed",
    (section) => {
      const ordered = ["a", "b", "c", "d"].map((id) =>
        makeThread({
          id: ThreadId.make(id),
          title: id,
          pinnedAt: section === "pinned" ? NOW : null,
        }),
      );
      const ids = ordered.map((row) => `${row.environmentId}:${row.id}`);
      const direction = { targetId: ids[0]!, placement: "before" as const };
      const assignments = createThreadMovePlanner({
        ordered,
        section,
        reorderableEnvironmentIds: new Set([environmentId]),
      })(ids[3]!, direction)!;
      const pending = createPendingThreadOrder({
        section,
        ordered,
        movedId: ids[3]!,
        direction,
        assignments,
      });
      expect(pending.orderedIds).toEqual([ids[3], ids[0], ids[1], ids[2]]);
      const field = section === "pinned" ? "pinOrderKey" : "activeOrderKey";
      const confirmed = ordered.map((row) => ({
        ...row,
        [field]:
          assignments.find((a) => a.id === `${row.environmentId}:${row.id}`)?.orderKey ??
          row[field],
      }));
      expect(
        getThreadListV2OrderedSection({ threads: confirmed, section, now: NOW }).map(
          (row) => `${row.environmentId}:${row.id}`,
        ),
      ).toEqual(pending.orderedIds);
      expect(
        reconcilePendingThreadOrder({ ...pending, commandsComplete: true }, confirmed),
      ).toBeNull();
    },
  );

  it("moves past an old server's keyless row by writing only the moved row", () => {
    const old = EnvironmentId.make("old-server");
    const ordered = [environmentId, old, environmentId].map((env, index) =>
      makeThread({
        id: ThreadId.make(String(index)),
        title: String(index),
        environmentId: env,
      }),
    );
    expect(
      createThreadMovePlanner({
        ordered,
        section: "active",
        reorderableEnvironmentIds: new Set([environmentId]),
      })(`${environmentId}:2`, { targetId: `${environmentId}:0`, placement: "before" }),
    ).toEqual([{ id: `${environmentId}:2`, orderKey: expect.any(String) }]);
  });
});

it("moves past an old server one step or in a long drop", () => {
  const old = EnvironmentId.make("old-server");
  const ordered = [
    makeThread({ id: ThreadId.make("a"), title: "a" }),
    makeThread({ id: ThreadId.make("b"), title: "b", environmentId: old }),
    makeThread({ id: ThreadId.make("c"), title: "c", activeOrderKey: "h" }),
    makeThread({ id: ThreadId.make("d"), title: "d", activeOrderKey: "p" }),
  ];
  const planner = createThreadMovePlanner({
    ordered,
    section: "active",
    reorderableEnvironmentIds: new Set([environmentId]),
  });
  const movedId = `${environmentId}:a`;
  expect(planner(movedId, "up")).toBeNull();
  expect(planner(movedId, "down")?.map(({ id }) => id)).toEqual([movedId]);
  const assignments = planner(movedId, { targetId: `${environmentId}:d`, placement: "after" });
  expect(assignments).toHaveLength(1);
  expect(assignments![0]!.id).toBe(movedId);
  expect(assignments![0]!.orderKey > "p").toBe(true);
});

describe("cross-section thread drops", () => {
  it.each(["pinned", "active"] as const)("inserts into an empty %s section", (section) => {
    const thread = makeThread({ id: ThreadId.make("source"), title: "source" });
    const id = `${thread.environmentId}:${thread.id}`;
    const destination = { section, targetId: null, placement: "before" as const };
    expect(threadOrderAfterMove([], id, destination)).toEqual([id]);
    const plan = createThreadMovePlanner({
      ordered: [],
      allThreads: [thread],
      section,
      reorderableEnvironmentIds: new Set([environmentId]),
    })(id, destination);
    expect(plan).toHaveLength(1);
    expect(plan![0]!.id).toBe(id);
  });
  it("places an incoming row between existing anchors without rewriting them", () => {
    const a = makeThread({ id: ThreadId.make("a"), title: "a", pinOrderKey: "h" });
    const b = makeThread({ id: ThreadId.make("b"), title: "b", pinOrderKey: "z" });
    const source = makeThread({ id: ThreadId.make("source"), title: "source" });
    const id = `${environmentId}:source`;
    const destination = {
      section: "pinned" as const,
      targetId: `${environmentId}:b`,
      placement: "before" as const,
    };
    const plan = createThreadMovePlanner({
      ordered: [a, b],
      allThreads: [a, b, source],
      section: "pinned",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(id, destination);
    expect(plan).toHaveLength(1);
    expect(plan![0]!.orderKey > "h" && plan![0]!.orderKey < "z").toBe(true);
    expect(
      threadOrderAfterMove([`${environmentId}:a`, `${environmentId}:b`], id, destination),
    ).toEqual([`${environmentId}:a`, id, `${environmentId}:b`]);
  });
  it("rejects removed targets and unsupported incoming sources", () => {
    expect(
      threadOrderAfterMove(["a"], "source", {
        section: "active",
        targetId: "gone",
        placement: "before",
      }),
    ).toBeNull();
    const source = makeThread({ id: ThreadId.make("source"), title: "source" });
    expect(
      createThreadMovePlanner({
        ordered: [],
        allThreads: [source],
        section: "active",
        reorderableEnvironmentIds: new Set(),
      })(`${environmentId}:source`, { section: "active", targetId: null, placement: "before" }),
    ).toBeNull();
  });
  it("clears pinning and snooze when returning a parked thread to Active", () => {
    const thread = makeThread({
      id: ThreadId.make("parked"),
      title: "parked",
      pinnedAt: NOW,
      snoozedAt: NOW,
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    });
    expect(threadDropLifecycle(thread, "active", NOW)).toEqual({
      pin: false,
      unpin: true,
      unsnooze: true,
    });
    expect(threadDropLifecycle(thread, "pinned", NOW)).toEqual({
      pin: true,
      unpin: false,
      unsnooze: false,
    });
  });
});

it("excludes subagents from navigation, search and ordering while retaining user forks", () => {
  const root = makeThread({ id: ThreadId.make("root"), title: "Root" });
  const child = makeThread({
    id: ThreadId.make("child"),
    title: "Child",
    lineage: { parentThreadId: root.id, rootThreadId: root.id, relationshipToParent: "subagent" },
  });
  const fork = makeThread({
    id: ThreadId.make("fork"),
    title: "Fork",
    lineage: { parentThreadId: root.id, rootThreadId: root.id, relationshipToParent: "fork" },
  });
  const threads = [root, child, fork];
  expect(
    buildThreadListV2Items({ threads, environmentId: null, searchQuery: "", now: NOW }).items.map(
      (item) => item.thread.id,
    ),
  ).toEqual([fork.id, root.id]);
  expect(
    buildThreadListV2Items({ threads, environmentId: null, searchQuery: "Child", now: NOW }).items,
  ).toEqual([]);
  expect(
    getThreadListV2OrderedSection({ threads, section: "active", now: NOW }).map(
      (thread) => thread.id,
    ),
  ).toEqual([fork.id, root.id]);
});

const BASE_MS = Date.parse(NOW);
const isoAt = (ms: number) => new Date(ms).toISOString();
const MINUTE_MS = 60_000;

function buildTickList(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  clockMs: number,
  pendingTasks: ReadonlyArray<PendingNewTask>,
  options?: {
    readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
    readonly queuedThreadKeys?: ReadonlySet<string>;
    readonly moveTargets?: ReadonlyMap<string, ThreadListV2RowMoves>;
    readonly shelfPreferencesLoading?: boolean;
  },
): ThreadListV2ListItem[] {
  const now = isoAt(clockMs);
  const layout = buildThreadListV2Items({
    threads,
    environmentId: null,
    searchQuery: "",
    now,
    scheduledShelfExpanded: true,
  });
  return buildThreadListV2ListItems({
    items: layout.items,
    pendingTasks,
    scheduledCount: layout.scheduledCount,
    scheduledShelfExpanded: true,
    scheduledShelfHeaderIndex: layout.scheduledShelfHeaderIndex,
    snoozeLabelNow: now,
    ...(options?.snoozeEnvironmentIds
      ? { snoozeEnvironmentIds: options.snoozeEnvironmentIds }
      : {}),
    ...(options?.queuedThreadKeys ? { queuedThreadKeys: options.queuedThreadKeys } : {}),
    ...(options?.moveTargets ? { moveTargets: options.moveTargets } : {}),
    ...(options?.shelfPreferencesLoading !== undefined
      ? { shelfPreferencesLoading: options.shelfPreferencesLoading }
      : {}),
  });
}

function itemsByThreadKey(items: ReadonlyArray<ThreadListV2ListItem>) {
  const byKey = new Map<string, ThreadListV2ListItem>();
  for (const item of items) byKey.set(item.key, item);
  return byKey;
}

describe("threadListV2ListItemsAreEqual", () => {
  const thread = makeThread({
    id: ThreadId.make("eq"),
    title: "eq",
    latestUserMessageAt: isoAt(BASE_MS - 5 * MINUTE_MS),
  });
  const layout = buildThreadListV2Items({
    threads: [thread],
    environmentId: null,
    searchQuery: "",
    now: NOW,
  });
  const queued = makePendingTask("eq-queued");
  const build = () =>
    buildThreadListV2ListItems({
      items: layout.items,
      pendingTasks: [queued],
      snoozeLabelNow: NOW,
    });

  it("treats rebuilt wrappers over identical rows as equal", () => {
    const first = build();
    const second = build();
    expect(first.length).toBe(second.length);
    for (let index = 0; index < first.length; index += 1) {
      expect(first[index]).not.toBe(second[index]);
      expect(threadListV2ListItemsAreEqual(first[index]!, second[index]!)).toBe(true);
    }
  });

  it("notices a changed wake countdown label", () => {
    const snoozedLayout = buildThreadListV2Items({
      threads: [
        makeThread({
          id: ThreadId.make("wake"),
          title: "wake",
          snoozedAt: NOW,
          snoozedUntil: isoAt(BASE_MS + 61 * MINUTE_MS),
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      scheduledShelfExpanded: true,
    });
    const earlier = buildThreadListV2ListItems({
      items: snoozedLayout.items,
      pendingTasks: [],
      scheduledShelfExpanded: true,
      snoozeLabelNow: NOW,
    });
    const later = buildThreadListV2ListItems({
      items: snoozedLayout.items,
      pendingTasks: [],
      scheduledShelfExpanded: true,
      snoozeLabelNow: isoAt(BASE_MS + MINUTE_MS),
    });
    const rows = (items: ThreadListV2ListItem[]) => {
      const row = items.find((item) => item.key === `v2-thread:${environmentId}:wake`);
      expect(row?.type).toBe("v2-thread");
      if (row?.type !== "v2-thread") throw new Error("missing snoozed row");
      return row;
    };
    expect(rows(earlier).snoozeWakeLabelText).toBe("2h");
    expect(rows(later).snoozeWakeLabelText).toBe("1h");
    expect(threadListV2ListItemsAreEqual(rows(earlier), rows(later))).toBe(false);
  });

  it("labels a thread snoozed indefinitely with upstream's ∞, as it has no wake to count down to", () => {
    const snoozedLayout = buildThreadListV2Items({
      threads: [
        makeThread({
          id: ThreadId.make("wake"),
          title: "wake",
          snoozedAt: NOW,
          snoozedUntil: INDEFINITE_SNOOZE_UNTIL,
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      parkedShelfExpanded: true,
    });
    const row = buildThreadListV2ListItems({
      items: snoozedLayout.items,
      pendingTasks: [],
      parkedShelfExpanded: true,
      snoozeLabelNow: NOW,
    }).find((item) => item.key === `v2-thread:${environmentId}:wake`);
    if (row?.type !== "v2-thread") throw new Error("missing snoozed row");
    expect(row.snoozeWakeLabelText).toBe("∞");
    expect(
      threadListV2RowAccessibilityLabel({
        title: "wake",
        variant: row.item.variant,
        woke: false,
        statusLabel: undefined,
        timeLabel: row.timeLabel,
        snoozeWakeLabel: row.snoozeWakeLabelText,
        providerNameLabel: null,
        hasQueuedMessages: false,
        regeneratingTitle: false,
      }),
    ).toBe("wake, ∞");
  });

  it("notices a trailing-divider flip caused by a neighbour change", () => {
    const threadA = makeThread({ id: ThreadId.make("flip-a"), title: "flip a" });
    const threadB = makeThread({ id: ThreadId.make("flip-b"), title: "flip b" });
    const bare = buildThreadListV2ListItems({
      items: buildThreadListV2Items({
        threads: [threadA, threadB],
        environmentId: null,
        searchQuery: "",
        now: NOW,
      }).items,
      pendingTasks: [],
      snoozeLabelNow: NOW,
    });
    const snoozedB = makeThread({
      id: ThreadId.make("flip-b"),
      title: "flip b",
      snoozedAt: NOW,
      snoozedUntil: "2099-01-01T00:00:00.000Z",
    });
    const withSnoozed = buildThreadListV2ListItems({
      items: buildThreadListV2Items({
        threads: [threadA, snoozedB],
        environmentId: null,
        searchQuery: "",
        now: NOW,
        scheduledShelfExpanded: true,
      }).items,
      pendingTasks: [],
      scheduledCount: 1,
      scheduledShelfExpanded: true,
      scheduledShelfHeaderIndex: 1,
      snoozeLabelNow: NOW,
    });
    const firstA = bare[0]!;
    const secondA = withSnoozed[0]!;
    expect(firstA.type === "v2-thread" && firstA.showTrailingDivider).toBe(true);
    expect(secondA.type === "v2-thread" && secondA.showTrailingDivider).toBe(false);
    expect(threadListV2ListItemsAreEqual(firstA, secondA)).toBe(false);
  });
});

describe("thread list Woke marker", () => {
  const wokeAt = isoAt(BASE_MS - MINUTE_MS);
  const thread = makeThread({
    id: ThreadId.make("woke"),
    title: "Woke",
    latestUserMessageAt: isoAt(BASE_MS - 90 * MINUTE_MS),
    snoozedAt: isoAt(BASE_MS - 60 * MINUTE_MS),
    snoozedUntil: wokeAt,
    lastVisitedAt: null,
  });

  it("keeps a timer wake through a plain visit until acknowledgement reaches its timestamp", () => {
    expect(resolveThreadListV2WokeAt(thread, { now: NOW })).toBe(wokeAt);
    expect(
      resolveThreadListV2WokeAt(
        { ...thread, lastVisitedAt: isoAt(BASE_MS - 30 * MINUTE_MS) },
        { now: NOW },
      ),
    ).toBe(wokeAt);
    expect(
      resolveThreadListV2WokeAt({ ...thread, lastVisitedAt: wokeAt }, { now: NOW }),
    ).toBeNull();
    expect(resolveThreadListV2WokeAt({ ...thread, lastVisitedAt: "invalid" }, { now: NOW })).toBe(
      wokeAt,
    );
  });

  it("stays hidden while snoozed and on servers without visited tracking", () => {
    expect(resolveThreadListV2WokeAt(thread, { now: isoAt(BASE_MS - 2 * MINUTE_MS) })).toBeNull();
    // A settled mark no longer hides the marker.
    expect(resolveThreadListV2WokeAt({ ...thread, settledOverride: "settled" }, { now: NOW })).toBe(
      resolveThreadListV2WokeAt(thread, { now: NOW }),
    );
    expect(
      resolveThreadListV2WokeAt({ ...thread, lastVisitedAt: undefined }, { now: NOW }),
    ).toBeNull();
    expect(resolveThreadListV2WokeAt({ ...thread, snoozedUntil: null }, { now: NOW })).toBeNull();
  });

  it("keeps an early failure wake acknowledged after the scheduled time passes", () => {
    const completedAt = isoAt(BASE_MS - 2 * MINUTE_MS);
    const failed = makeThread({
      ...thread,
      snoozedUntil: isoAt(BASE_MS + MINUTE_MS),
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: "Run failed",
        updatedAt: completedAt,
      },
      latestRun: {
        runId: RunId.make("woke-run"),
        status: "failed",
        requestedAt: isoAt(BASE_MS - 3 * MINUTE_MS),
        startedAt: isoAt(BASE_MS - 3 * MINUTE_MS),
        completedAt,
        assistantMessageId: null,
      },
    });
    expect(resolveThreadListV2WokeAt(failed, { now: NOW })).toBe(completedAt);
    expect(
      resolveThreadListV2WokeAt(
        { ...failed, lastVisitedAt: completedAt },
        { now: isoAt(BASE_MS + 2 * MINUTE_MS) },
      ),
    ).toBeNull();
  });

  it("updates a recycled row at the wake boundary even without a new shell or minute tick", () => {
    const waking = { ...thread, snoozedUntil: isoAt(BASE_MS + 30_000) };
    const layout = (now: string) =>
      buildThreadListV2Items({
        threads: [waking],
        environmentId: null,
        searchQuery: "",
        now,
        snoozeEnvironmentIds: new Set<EnvironmentId>(),
      });
    const list = (now: string) =>
      buildThreadListV2ListItems({
        items: layout(now).items,
        pendingTasks: [],
        snoozeLabelNow: isoAt(BASE_MS),
      });
    const before = list(NOW)[0]!;
    const after = list(isoAt(BASE_MS + 37_500))[0]!;
    expect(before.type === "v2-thread" && before.item.wokeAt).toBeNull();
    expect(after.type === "v2-thread" && after.item.wokeAt).toBe(waking.snoozedUntil);
    expect(after.type === "v2-thread" && after.timeLabel).toBe("");
    expect(threadListV2ListItemsAreEqual(before, after)).toBe(false);
  });
});

describe("buildThreadListV2ListItems row-state stamps", () => {
  const readyThread = makeThread({
    id: ThreadId.make("stamp-ready"),
    title: "stamp ready",
    latestUserMessageAt: isoAt(BASE_MS - 5 * MINUTE_MS),
  });
  const snoozedThread = makeThread({
    id: ThreadId.make("stamp-snoozed"),
    title: "stamp snoozed",
    snoozedAt: isoAt(BASE_MS - 3 * 24 * 60 * MINUTE_MS),
    snoozedUntil: "2099-01-01T00:00:00.000Z",
  });
  const allEnvironments = new Set<EnvironmentId>([environmentId]);

  it("ages a read row from its latest reply", () => {
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.useFakeTimers({ now: BASE_MS });
    const label = (latestUserMessageAt: string, completedAt: string) => {
      const thread = makeThread({
        id: ThreadId.make("stamp-read"),
        title: "stamp read",
        latestUserMessageAt,
        lastVisitedAt: isoAt(BASE_MS),
        latestRun: {
          runId: RunId.make("stamp-read-run"),
          status: "completed",
          requestedAt: latestUserMessageAt,
          startedAt: latestUserMessageAt,
          completedAt,
          assistantMessageId: null,
        },
      });
      const row = buildTickList([thread], BASE_MS, [])[0]!;
      return row.type === "v2-thread" ? row.timeLabel : null;
    };
    expect(label(isoAt(BASE_MS - 40 * MINUTE_MS), isoAt(BASE_MS - 2 * MINUTE_MS))).toBe("2m");
  });

  it("stamps queued outbox messages onto the matching row and notices removal", () => {
    const queued = buildTickList([readyThread, snoozedThread], BASE_MS, [], {
      queuedThreadKeys: new Set([`${environmentId}:stamp-ready`]),
      snoozeEnvironmentIds: allEnvironments,
    });
    const plain = buildTickList([readyThread, snoozedThread], BASE_MS, [], {
      queuedThreadKeys: new Set<string>(),
      snoozeEnvironmentIds: allEnvironments,
    });
    const byKey = (items: ThreadListV2ListItem[]) => itemsByThreadKey(items);
    const readyQueued = byKey(queued).get(`v2-thread:${environmentId}:stamp-ready`)!;
    const readyPlain = byKey(plain).get(`v2-thread:${environmentId}:stamp-ready`)!;
    const snoozedQueued = byKey(queued).get(`v2-thread:${environmentId}:stamp-snoozed`)!;
    const snoozedPlain = byKey(plain).get(`v2-thread:${environmentId}:stamp-snoozed`)!;
    expect(readyQueued.type === "v2-thread" && readyQueued.hasQueuedMessages).toBe(true);
    expect(readyPlain.type === "v2-thread" && readyPlain.hasQueuedMessages).toBe(false);
    expect(threadListV2ListItemsAreEqual(readyQueued, readyPlain)).toBe(false);
    expect(threadListV2ListItemsAreEqual(snoozedQueued, snoozedPlain)).toBe(true);
  });

  it("notices move-target changes on card rows without a shell update", () => {
    const movable = { moveUpTarget: "above", moveDownTarget: "below" };
    const permissive = new Map([
      [`${environmentId}:stamp-ready`, movable],
      [`${environmentId}:stamp-snoozed`, movable],
    ]);
    const blocked = new Map([[`${environmentId}:stamp-snoozed`, movable]]);
    const open = buildTickList([readyThread, snoozedThread], BASE_MS, [], {
      moveTargets: permissive,
      snoozeEnvironmentIds: allEnvironments,
    });
    const closed = buildTickList([readyThread, snoozedThread], BASE_MS, [], {
      moveTargets: blocked,
      snoozeEnvironmentIds: allEnvironments,
    });
    const readyOpen = itemsByThreadKey(open).get(`v2-thread:${environmentId}:stamp-ready`)!;
    const readyClosed = itemsByThreadKey(closed).get(`v2-thread:${environmentId}:stamp-ready`)!;
    expect(readyOpen.type === "v2-thread" && readyOpen.moveUpTarget).toBe("above");
    expect(readyClosed.type === "v2-thread" && readyClosed.moveUpTarget).toBe(null);
    expect(threadListV2ListItemsAreEqual(readyOpen, readyClosed)).toBe(false);
    const snoozedOpen = itemsByThreadKey(open).get(`v2-thread:${environmentId}:stamp-snoozed`)!;
    const snoozedClosed = itemsByThreadKey(closed).get(`v2-thread:${environmentId}:stamp-snoozed`)!;
    expect(snoozedOpen.type === "v2-thread" && snoozedOpen.moveUpTarget).toBe(null);
    expect(threadListV2ListItemsAreEqual(snoozedOpen, snoozedClosed)).toBe(true);
  });
});

describe("Working section beta", () => {
  const running = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: NOW,
  };
  const finishedAt = (id: string, completedAt: string) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      createdAt: "2026-06-01T00:00:00.000Z",
      latestRun: {
        runId: RunId.make(`run-${id}`),
        status: "completed",
        requestedAt: "2026-06-01T00:00:00.000Z",
        startedAt: "2026-06-01T00:00:00.000Z",
        completedAt,
        assistantMessageId: null,
      },
    });
  const threads = [
    finishedAt("finished-early", "2026-06-01T01:00:00.000Z"),
    finishedAt("finished-late", "2026-06-01T03:00:00.000Z"),
    makeThread({ id: ThreadId.make("working"), title: "working", runtime: running }),
    makeThread({
      id: ThreadId.make("asks-approval"),
      title: "asks-approval",
      createdAt: "2026-06-01T02:00:00.000Z",
      runtime: running,
      hasPendingApprovals: true,
    }),
    makeThread({
      id: ThreadId.make("pinned-working"),
      title: "pinned-working",
      runtime: running,
      pinnedAt: "2026-06-01T00:00:00.000Z",
    }),
  ];
  const build = (input: Partial<Parameters<typeof buildThreadListV2Items>[0]> = {}) =>
    buildThreadListV2Items({
      threads,
      environmentId: null,
      searchQuery: "",
      now: NOW,
      workingShelfEnabled: true,
      ...input,
    });
  const ids = (layout: ReturnType<typeof buildThreadListV2Items>) =>
    layout.items.map((item) => item.thread.id);

  it("folds unpinned working threads into a collapsed shelf", () => {
    const layout = build();
    expect(ids(layout)).toEqual([
      "pinned-working",
      "finished-late",
      "asks-approval",
      "finished-early",
    ]);
    expect(layout.workingCount).toBe(1);
    expect(layout.workingShelfHeaderIndex).toBe(4);

    const off = build({ workingShelfEnabled: false });
    expect(ids(off)).toContain("working");
    expect(off.workingCount).toBe(0);
  });

  it("preserves pins and Working membership across connection loss and recovery", () => {
    const before = build({ workingShelfExpanded: true });
    for (const connectionPhase of ["reconnecting", "offline", "connected"] as const) {
      const layout = build({
        workingShelfExpanded: true,
        threads: threads.map((thread) => ({ ...thread, connectionPhase })),
      });
      expect(ids(layout)).toEqual(ids(before));
      expect(layout.workingCount).toBe(before.workingCount);
      expect(layout.items[0]?.thread.id).toBe("pinned-working");
      expect(layout.items[0]?.thread.runtime?.status).toBe("running");
    }
  });

  it("keeps an inactive row in Working during the shared grace and returns it on expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    const tracker = createInboxReturnTracker();
    const working = makeThread({ id: ThreadId.make("grace"), title: "grace", runtime: running });
    const inactive = { ...working, runtime: null };
    const render = () =>
      build({
        threads: [inactive],
        workingShelfExpanded: true,
        isWorking: tracker.isWorking,
        inboxReturnAt: tracker.returnedAt,
      });
    try {
      tracker.observe([working]);
      tracker.observe([inactive]);
      expect(render().workingCount).toBe(1);
      expect(render().items[0]?.thread.runtime).toBeNull();
      vi.advanceTimersByTime(2_000);
      expect(render().workingCount).toBe(0);
      expect(ids(render())).toEqual(["grace"]);
      expect(tracker.returnedAt(inactive)).toBe(Date.parse(NOW) + 2_000);
    } finally {
      tracker.observe(null);
      vi.useRealTimers();
    }
  });

  it("orders the inbox by the latest return this device observed", () => {
    const layout = build({
      inboxReturnAt: (thread) =>
        thread.id === "finished-early" ? Date.parse("2026-06-01T04:00:00.000Z") : undefined,
    });
    expect(ids(layout).slice(1)).toEqual(["finished-early", "finished-late", "asks-approval"]);
  });

  it("places the shelf after queued tasks and before snoozed threads", () => {
    const layout = buildThreadListV2Items({
      threads: [
        makeThread({ id: ThreadId.make("active"), title: "active" }),
        makeThread({ id: ThreadId.make("working"), title: "working", runtime: running }),
        makeThread({
          id: ThreadId.make("snoozed"),
          title: "snoozed",
          runtime: running,
          snoozedUntil: "2026-06-03T09:00:00.000Z",
          snoozedAt: "2026-06-01T12:00:00.000Z",
        }),
        makeThread({
          id: ThreadId.make("settled"),
          title: "settled",
          settledOverride: "settled",
          settledAt: NOW,
        }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      workingShelfEnabled: true,
      workingShelfExpanded: true,
      scheduledShelfExpanded: true,
    });
    const items = buildThreadListV2ListItems({
      items: layout.items,
      pendingTasks: [makePendingTask("queued")],
      workingCount: layout.workingCount,
      workingShelfExpanded: true,
      workingShelfHeaderIndex: layout.workingShelfHeaderIndex,
      scheduledCount: layout.scheduledCount,
      scheduledShelfExpanded: true,
      scheduledShelfHeaderIndex: layout.scheduledShelfHeaderIndex,
    });
    expect(
      items.map((item) =>
        item.type === "v2-thread"
          ? item.item.thread.id
          : item.type === "v2-pending"
            ? item.pendingTask.title
            : item.type,
      ),
    ).toEqual([
      "queued",
      "active",
      "settled",
      "v2-working-shelf",
      "working",
      "v2-scheduled-shelf",
      "snoozed",
    ]);
  });
});

describe("agent tiles and Workers", () => {
  const at = (hour: number) => `2026-06-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const firstmate = makeThread({
    id: ThreadId.make("firstmate"),
    title: "Firstmate",
    coordinator: true,
    pinnedAt: at(0),
    pinOrderKey: "h",
    createdAt: at(1),
  });
  const albert = makeThread({
    id: ThreadId.make("albert"),
    title: "Albert",
    pinnedAt: at(0),
    pinOrderKey: "n",
    createdAt: at(2),
  });
  const worker = (id: string, hour: number, overrides: Partial<EnvironmentThreadShell> = {}) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      crewOf: ThreadId.make("firstmate"),
      createdAt: at(hour),
      ...overrides,
    });
  const docs = worker("docs", 3);
  const tests = worker("tests", 4, { statusLabel: "Testing" });
  const pinnedWorker = worker("pinned-worker", 5, { pinnedAt: at(0), pinOrderKey: "a" });
  const mine = makeThread({ id: ThreadId.make("mine"), title: "mine", createdAt: at(6) });
  const threads = [docs, albert, firstmate, tests, mine, pinnedWorker];
  const key = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;
  const list = (
    input: {
      readonly threads?: ReadonlyArray<EnvironmentThreadShell>;
      readonly searchQuery?: string;
      readonly expanded?: boolean;
      readonly selectedThreadKey?: string | null;
      readonly pendingTasks?: ReadonlyArray<PendingNewTask>;
      readonly shelfPreferencesLoading?: boolean;
    } = {},
  ) => {
    const scope = {
      threads: input.threads ?? threads,
      environmentId: null,
      searchQuery: input.searchQuery ?? "",
      now: NOW,
    };
    const agents = resolveThreadListV2Agents(scope);
    const layout = buildThreadListV2Items({
      ...scope,
      agents: new Set(agents.map((agent) => agent.thread)),
      workingShelfEnabled: false,
    });
    return buildThreadListV2ListItems({
      items: layout.items,
      pendingTasks: input.pendingTasks ?? [],
      agents,
      workers:
        scope.searchQuery === ""
          ? { count: layout.listedCount, expanded: input.expanded ?? false }
          : undefined,
      selectedThreadKey: input.selectedThreadKey ?? null,
      shelfPreferencesLoading: input.shelfPreferencesLoading,
    });
  };
  const describeList = (items: ReadonlyArray<ThreadListV2ListItem>) =>
    items.map((item) =>
      item.type === "v2-agent-tiles"
        ? `tiles ${item.agents.map((agent) => agent.thread.id).join(",")}`
        : item.type === "v2-workers-shelf"
          ? `workers ${item.count} ${item.expanded} ${item.disabled}`
          : item.type === "v2-thread"
            ? `${item.item.thread.id}${item.item.crew ? " crew" : ""} ${item.showTrailingDivider}`
            : item.type === "v2-pending"
              ? `pending ${item.pendingTask.title}`
              : item.type,
    );

  it("tiles the pinned threads that are not crew, in pin order, and keeps them out of Workers", () => {
    expect(describeList(list({ expanded: true }))).toEqual([
      "tiles firstmate,albert",
      "workers 4 true false",
      "pinned-worker crew true",
      "mine true",
      "tests crew true",
      "docs crew false",
    ]);
  });

  it("starts Workers closed, keeping its count and the open thread", () => {
    expect(describeList(list())).toEqual(["tiles firstmate,albert", "workers 4 false false"]);
    expect(describeList(list({ selectedThreadKey: key(tests) }))).toEqual([
      "tiles firstmate,albert",
      "workers 4 false false",
      "tests crew false",
    ]);
    expect(describeList(list({ shelfPreferencesLoading: true }))[1]).toBe("workers 4 false true");
  });

  it("counts a pending task as a worker and lists it once Workers opens", () => {
    const pendingTasks = [makePendingTask("queued")];
    expect(describeList(list({ pendingTasks }))[1]).toBe("workers 5 false false");
    expect(describeList(list({ pendingTasks, expanded: true })).slice(1, 3)).toEqual([
      "workers 5 true false",
      "pending queued",
    ]);
  });

  it("tiles a snoozed agent and drops Workers when nothing else is listed", () => {
    const snoozedAlbert = { ...albert, snoozedAt: at(1), snoozedUntil: "2026-06-03T09:00:00.000Z" };
    expect(describeList(list({ threads: [firstmate, snoozedAlbert] }))).toEqual([
      "tiles firstmate,albert",
    ]);
  });

  it("returns an unpinned agent to Workers", () => {
    const unpinned = { ...albert, pinnedAt: null, pinOrderKey: null };
    expect(describeList(list({ threads: [firstmate, unpinned], expanded: true }))).toEqual([
      "tiles firstmate",
      "workers 1 true false",
      "albert false",
    ]);
  });

  it("moves a pinned Workers card past the next card Workers shows, not an agent tile", () => {
    const pinnedTests = worker("pinned-tests", 7, { pinnedAt: at(0), pinOrderKey: "t" });
    const before = [...threads, pinnedTests];
    const agents = new Set(
      resolveThreadListV2Agents({
        threads: before,
        environmentId: null,
        searchQuery: "",
        now: NOW,
      }).map((agent) => agent.thread),
    );
    const moves = resolveThreadListV2RowMoves({
      threads: before,
      section: "pinned",
      now: NOW,
      reorderableEnvironmentIds: new Set([environmentId]),
      agents,
    });
    expect(moves.get(key(pinnedWorker))).toEqual({
      moveUpTarget: null,
      moveDownTarget: key(pinnedTests),
    });
    expect(moves.get(key(pinnedTests))).toEqual({
      moveUpTarget: key(pinnedWorker),
      moveDownTarget: null,
    });

    const assignments = createThreadMovePlanner({
      ordered: getThreadListV2OrderedSection({ threads: before, section: "pinned", now: NOW }),
      allThreads: before,
      section: "pinned",
      reorderableEnvironmentIds: new Set([environmentId]),
    })(key(pinnedWorker), { targetId: key(pinnedTests), placement: "after" });
    const orderKeys = new Map(assignments?.map(({ id, orderKey }) => [id, orderKey]));
    const after = before.map((thread) => ({
      ...thread,
      pinOrderKey: orderKeys.get(key(thread)) ?? thread.pinOrderKey,
    }));
    expect(describeList(list({ threads: after, expanded: true })).slice(0, 4)).toEqual([
      "tiles firstmate,albert",
      "workers 5 true false",
      "pinned-tests crew true",
      "pinned-worker crew true",
    ]);
  });

  it("lists search results flat, with no tiles and no Workers", () => {
    expect(describeList(list({ searchQuery: "docs" }))).toEqual(["docs crew false"]);
  });

  it("notices rebuilt tiles and a Workers section that opened or closed", () => {
    const open = list({ expanded: true });
    const closed = list();
    expect(threadListV2ListItemsAreEqual(open[0]!, list({ expanded: true })[0]!)).toBe(true);
    expect(threadListV2ListItemsAreEqual(open[1]!, closed[1]!)).toBe(false);
    const working = list({
      threads: threads.map((thread) =>
        thread.id === albert.id ? { ...thread, statusLabel: "Busy" } : thread,
      ),
    });
    expect(threadListV2ListItemsAreEqual(closed[0]!, working[0]!)).toBe(false);
  });
});

describe("world home worker boxes", () => {
  const at = (hour: number) => `2026-06-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const firstmate = makeThread({
    id: ThreadId.make("firstmate"),
    title: "Firstmate",
    pinnedAt: at(0),
    pinOrderKey: "h",
    createdAt: at(1),
    hasPendingApprovals: true,
  });
  const albert = makeThread({
    id: ThreadId.make("albert"),
    title: "Albert",
    pinnedAt: at(0),
    pinOrderKey: "n",
    createdAt: at(2),
    remoteWorking: true,
  });
  const worker = (id: string, hour: number, overrides: Partial<EnvironmentThreadShell> = {}) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      crewOf: ThreadId.make("firstmate"),
      createdAt: at(hour),
      ...overrides,
    });
  const agentsOf = (threads: ReadonlyArray<EnvironmentThreadShell>) =>
    resolveThreadListV2Agents({ threads, environmentId: null, searchQuery: "", now: NOW });

  it.each([
    { card: "a live run", overrides: { remoteWorking: true }, state: "working" },
    { card: "FirstMate's Testing", overrides: { statusLabel: "Testing" }, state: "working" },
    { card: "FirstMate's Waiting", overrides: { statusLabel: "Waiting" }, state: "waiting" },
    { card: "a queued hand-over", overrides: { statusLabel: "Queued" }, state: "waiting" },
    { card: "a dated wait", overrides: { statusLabel: "Scheduled · 2 Dec" }, state: "waiting" },
    {
      card: "Waiting for captain",
      overrides: { statusLabel: "Waiting for captain" },
      state: "forYou",
    },
    { card: "FirstMate's Failed", overrides: { statusLabel: "Failed" }, state: "forYou" },
    { card: "an approval", overrides: { hasPendingApprovals: true }, state: "forYou" },
    { card: "a question", overrides: { hasPendingUserInput: true }, state: "forYou" },
    {
      card: "an approval under a stale Testing label",
      overrides: { hasPendingApprovals: true, statusLabel: "Testing" },
      state: "forYou",
    },
    { card: "nothing: finished and unlabelled", overrides: {}, state: null },
  ] as const)("draws a worker whose card says $card as $state", ({ overrides, state }) => {
    expect(resolveThreadListV2CrewState(worker("w", 3, overrides), { now: NOW, crew: true })).toBe(
      state,
    );
  });

  it("reads a coordinator's label only on a worker's card", () => {
    const labelled = makeThread({
      id: ThreadId.make("solo"),
      title: "solo",
      statusLabel: "Waiting for captain",
    });
    expect(resolveThreadListV2CrewState(labelled, { now: NOW, crew: false })).toBeNull();
  });

  it("gives a coordinator its workers' boxes in the order it started them", () => {
    const agents = agentsOf([
      worker("third", 5, { statusLabel: "Waiting for captain" }),
      albert,
      worker("first", 3, { remoteWorking: true }),
      firstmate,
      worker("finished", 6),
      worker("second", 4, { statusLabel: "Queued" }),
    ]);
    expect(
      agents.map((agent) => ({
        id: agent.thread.id,
        coordinator: agent.coordinator,
        state: agent.state,
        crewStates: agent.crewStates,
      })),
    ).toEqual([
      {
        id: "firstmate",
        coordinator: true,
        state: "forYou",
        crewStates: ["working", "waiting", "forYou"],
      },
      { id: "albert", coordinator: false, state: "working", crewStates: [] },
    ]);
    expect(countThreadListV2CrewStates(agents[0]?.crewStates ?? [])).toEqual({
      working: 1,
      waiting: 1,
      forYou: 1,
    });
  });

  it("seats a secondmate's crew with the agent at the top of its chain", () => {
    const secondmate = worker("secondmate", 3, { remoteWorking: true });
    const deckhand = makeThread({
      id: ThreadId.make("deckhand"),
      title: "deckhand",
      crewOf: ThreadId.make("secondmate"),
      createdAt: at(4),
      statusLabel: "Testing",
    });
    expect(agentsOf([deckhand, firstmate, secondmate])[0]?.crewStates).toEqual([
      "working",
      "working",
    ]);
  });

  it("leaves out archived workers and keeps a flagged coordinator with none", () => {
    const flagged = makeThread({
      id: ThreadId.make("flagged"),
      title: "Flagged",
      coordinator: true,
      pinnedAt: at(0),
      pinOrderKey: "a",
    });
    const archived = makeThread({
      id: ThreadId.make("archived"),
      title: "archived",
      crewOf: ThreadId.make("flagged"),
      archivedAt: at(9),
      remoteWorking: true,
    });
    const [agent] = agentsOf([flagged, archived]);
    expect(agent?.coordinator).toBe(true);
    expect(agent?.crewStates).toEqual([]);
  });

  it("re-renders the home when a worker's box changes", () => {
    const before = agentsOf([firstmate, worker("w", 3, { remoteWorking: true })]);
    const after = agentsOf([firstmate, worker("w", 3, { statusLabel: "Waiting for captain" })]);
    const item = (agents: typeof before): ThreadListV2ListItem => ({
      type: "v2-agent-tiles",
      key: "v2-agent-tiles",
      agents,
    });
    expect(threadListV2ListItemsAreEqual(item(before), item(before))).toBe(true);
    expect(threadListV2ListItemsAreEqual(item(before), item(after))).toBe(false);
  });
});

describe("ranked Workers page", () => {
  const at = (hour: number) => `2026-06-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const firstmate = makeThread({
    id: ThreadId.make("firstmate"),
    title: "Firstmate",
    pinnedAt: at(0),
    pinOrderKey: "h",
    createdAt: at(1),
  });
  const worker = (id: string, hour: number, overrides: Partial<EnvironmentThreadShell> = {}) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      crewOf: ThreadId.make("firstmate"),
      createdAt: at(hour),
      updatedAt: at(hour),
      ...overrides,
    });
  const ids = (layout: ReturnType<typeof buildThreadListV2Items>) =>
    layout.items.map((item) => item.thread.id);

  it.each([
    { card: "a live run", overrides: { remoteWorking: true }, rank: 0 },
    { card: "FirstMate's Testing", overrides: { statusLabel: "Testing" }, rank: 0 },
    {
      card: "Waiting for captain",
      overrides: { statusLabel: "Waiting for captain" },
      rank: 1,
    },
    { card: "an approval", overrides: { hasPendingApprovals: true }, rank: 1 },
    { card: "Queued", overrides: { statusLabel: "Queued" }, rank: 2 },
    { card: "FirstMate's Waiting", overrides: { statusLabel: "Waiting" }, rank: 3 },
    { card: "nothing: finished and unlabelled", overrides: {}, rank: 3 },
  ] as const)("ranks a worker whose card says $card at $rank", ({ overrides, rank }) => {
    expect(resolveThreadListV2WorkerRank(worker("w", 3, overrides), { now: NOW, crew: true })).toBe(
      rank,
    );
  });

  it("puts working first, then the captain's, then queued, then the rest, then snoozed", () => {
    const layout = buildThreadListV2Items({
      threads: [
        firstmate,
        worker("done", 2),
        worker("queued", 3, { statusLabel: "Queued" }),
        worker("captain", 4, { statusLabel: "Waiting for captain" }),
        worker("snoozed", 5, { remoteWorking: true, snoozedUntil: INDEFINITE_SNOOZE_UNTIL }),
        worker("working", 6, { remoteWorking: true }),
        worker("pinned-working", 7, { remoteWorking: true, pinnedAt: at(7), pinOrderKey: "a" }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      // The setting stays on, but a ranked list draws no Working shelf.
      workingShelfEnabled: false,
      parkedShelfExpanded: true,
      agents: new Set([firstmate]),
      ranked: true,
    });

    expect(ids(layout)).toEqual([
      "pinned-working",
      "working",
      "captain",
      "queued",
      "done",
      "snoozed",
    ]);
    expect(layout.workingShelfHeaderIndex).toBeNull();
    expect(layout.parkedShelfHeaderIndex).toBe(5);
    expect(layout.items.map((item) => item.pinned)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("keeps the list's own order within a rank", () => {
    const layout = buildThreadListV2Items({
      threads: [
        worker("older", 2, { remoteWorking: true, activeOrderKey: "b" }),
        worker("newer", 3, { remoteWorking: true, activeOrderKey: "a" }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
      ranked: true,
    });
    const unranked = buildThreadListV2Items({
      threads: [
        worker("older", 2, { remoteWorking: true, activeOrderKey: "b" }),
        worker("newer", 3, { remoteWorking: true, activeOrderKey: "a" }),
      ],
      environmentId: null,
      searchQuery: "",
      now: NOW,
    });
    expect(ids(layout)).toEqual(ids(unranked));
  });
});

describe("workers mini-map crew", () => {
  const at = (hour: number) => `2026-06-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const firstmate = makeThread({
    id: ThreadId.make("firstmate"),
    title: "Firstmate",
    pinnedAt: at(0),
    pinOrderKey: "h",
  });
  const albert = makeThread({
    id: ThreadId.make("albert"),
    title: "Albert",
    pinnedAt: at(0),
    pinOrderKey: "n",
  });
  const worker = (id: string, hour: number, overrides: Partial<EnvironmentThreadShell> = {}) =>
    makeThread({
      id: ThreadId.make(id),
      title: id,
      crewOf: ThreadId.make("firstmate"),
      createdAt: at(hour),
      ...overrides,
    });
  const crewOf = (threadId: string, threads: ReadonlyArray<EnvironmentThreadShell>) =>
    resolveThreadListV2CoordinatorCrew({ threads, environmentId, threadId, now: NOW });

  it("orders a coordinator's boxes working, then the captain's, then waiting", () => {
    const crew = crewOf("firstmate", [
      firstmate,
      albert,
      worker("waiting", 2, { statusLabel: "Queued" }),
      worker("captain", 3, { statusLabel: "Waiting for captain" }),
      worker("working", 4, { remoteWorking: true }),
      worker("finished", 5),
    ]);
    expect(crew?.states).toEqual(["working", "forYou", "waiting"]);
    expect(crew?.members.map((member) => member.id)).toEqual([
      "waiting",
      "captain",
      "working",
      "finished",
    ]);
  });

  it("has no crew for a thread that coordinates nothing", () => {
    expect(crewOf("albert", [firstmate, albert, worker("w", 2)])).toBeNull();
    expect(crewOf("missing", [firstmate, worker("w", 2)])).toBeNull();
  });
});
