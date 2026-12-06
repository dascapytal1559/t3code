import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionMenuItems, type ThreadActionMenuState } from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSnoozed: false,
  isParked: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? ["unpin", "unsnooze", "rename", "regenerate-title", "delete"]
        : ["pin", "snooze", "rename", "regenerate-title", "delete"];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  // Fork: a thread snoozed with no wake time is parked, and its way out reads Unpark.
  it.each([
    [false, "Wake thread"],
    [true, "Unpark thread"],
  ] as const)("labels the snoozed thread's way out (parked: %s) %s", (isParked, label) => {
    const items = buildThreadActionMenuItems({ ...baseState, isSnoozed: true, isParked });
    expect(items.find((item) => item.id === "unsnooze")?.label).toBe(label);
  });

  // Fork: the captain has no way to settle, un-settle or archive a thread (fork/README.md).
  it("offers no Settle, Un-settle, Auto-settle or Archive", () => {
    const ids = (items: ReturnType<typeof buildThreadActionMenuItems>): string[] =>
      items.flatMap((item) => [item.id, ...(item.children ?? []).map((child) => child.id)]);
    for (const isPinned of [false, true]) {
      for (const isSnoozed of [false, true]) {
        const menu = ids(buildThreadActionMenuItems({ ...baseState, isPinned, isSnoozed }));
        expect(menu.filter((id) => /settle|archive/.test(id))).toEqual([]);
      }
    }
  });

  // Fork: "Alert my phone" shows only on pinned agents, and reverses once on.
  it.each([
    [null, []],
    [false, ["phone-alerts-on"]],
    [true, ["phone-alerts-off"]],
  ] as const)("offers the phone alert switch for phoneAlerts %s", (phoneAlerts, expected) => {
    const items = buildThreadActionMenuItems({ ...baseState, isPinned: true, phoneAlerts });
    expect(items.map((item) => item.id).filter((id) => id.startsWith("phone-alerts"))).toEqual(
      expected,
    );
  });

  it("disables moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });
});
