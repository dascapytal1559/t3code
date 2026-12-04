import {
  EnvironmentId,
  ProviderDriverKind,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { limitAccountTable, limitColumnLabel, limitColumnSpan } from "./usageLimitAccountRows";

const now = Date.parse("2026-09-03T12:00:00.000Z");
const resetsAt = "2026-09-06T12:00:00.000Z";
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 10,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const satisfies ServerProviderUsageWindow;
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 20,
  resetsAt,
} as const satisfies ServerProviderUsageWindow;
const fable = {
  id: "seven_day_fable",
  kind: "weekly",
  label: "Weekly · Fable",
  usedPercent: 60,
  resetsAt,
} as const satisfies ServerProviderUsageWindow;

const spend = {
  id: "monthly_spend",
  kind: "monthly",
  label: "Monthly spend",
  usedPercent: 30,
} as const satisfies ServerProviderUsageWindow;

const account = (
  key: string,
  accountNumber: number,
  windows: ServerProviderUsageWindow[],
): LimitAccount => ({
  key,
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: key,
  email: undefined,
  plan: undefined,
  accentColor: undefined,
  providerOrder: accountNumber,
  accountNumber,
  environments: [],
  sourceLabel: null,
  checkedBy: EnvironmentId.make("env-a"),
  redeem: null,
  limits: { checkedAt: "2026-09-03T11:00:00.000Z", windows },
});

describe("limitAccountTable", () => {
  it("lists each account as a row of its weekly, then Fable, then the session, leaving spend off", () => {
    const [pool] = collectLimitPools(
      [
        account("Claude2", 2, [session, { ...weekly, usedPercent: 50 }, fable, spend]),
        account("Claude", 1, [session, weekly, { ...fable, usedPercent: 60 }]),
      ],
      now,
    );
    const table = limitAccountTable(pool!);

    expect(table.columns.map((column) => column.id)).toEqual([
      "seven_day",
      "seven_day_fable",
      "five_hour",
    ]);
    expect(
      table.rows.map((row) => [row.account.key, row.cells.map((cell) => cell?.window.usedPercent)]),
    ).toEqual([
      ["Claude", [20, 60, 10]],
      ["Claude2", [50, 60, 10]],
    ]);
  });

  it("leaves a cell empty where an account does not report that window", () => {
    const [pool] = collectLimitPools(
      [account("Claude", 1, [session, weekly, fable]), account("Claude2", 2, [weekly])],
      now,
    );

    expect(limitAccountTable(pool!).rows.map((row) => row.cells.map(Boolean))).toEqual([
      [true, true, true],
      [true, false, false],
    ]);
  });

  it("carries the pool's member, so a spent weekly blocks the session as the pooled bars do", () => {
    const [pool] = collectLimitPools(
      [
        account("Claude", 1, [
          { ...session, usedPercent: 40 },
          { ...weekly, usedPercent: 100, resetsAt: "2026-09-04T12:00:00.000Z" },
        ]),
      ],
      now,
    );
    const [weeklyCell, sessionCell] = limitAccountTable(pool!).rows[0]!.cells;

    expect(weeklyCell?.refillPercent).toBe(100);
    expect(sessionCell?.window.usedPercent).toBe(100);
    expect(sessionCell?.refillPercent).toBe(100);
  });
});

describe("limitColumnSpan", () => {
  it("splits the bar line's 12 parts weekly 6, a model's share 3, the session 3", () => {
    expect(limitColumnSpan(weekly)).toBe(6);
    expect(limitColumnSpan(fable)).toBe(3);
    expect(limitColumnSpan(session)).toBe(3);
  });
});

describe("limitColumnLabel", () => {
  it("names a model's share of the weekly by the model alone", () => {
    expect(limitColumnLabel(fable)).toBe("Fable");
    expect(limitColumnLabel(weekly)).toBe("Weekly");
    expect(limitColumnLabel(session)).toBe("Session");
  });
});
