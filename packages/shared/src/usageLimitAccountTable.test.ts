import {
  EnvironmentId,
  ProviderDriverKind,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  collectLimitPools,
  type LimitAccount,
  type LimitPool,
  limitAccountCard,
  limitAccountTables,
} from "./usageLimits.ts";
import {
  limitAccountLabel,
  limitCellSpokenLabel,
  limitColumnLabel,
  limitRowLabels,
  limitSpokenColumnLabel,
} from "./usageLimitsCopy.ts";

const now = Date.parse("2026-09-03T12:00:00.000Z");
const resetsAt = "2026-09-06T12:00:00.000Z";
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 10,
  resetsAt: "2026-09-03T14:00:00.000Z",
  windowDurationMins: 300,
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
  driver = "claudeAgent",
): LimitAccount => ({
  key,
  driver: ProviderDriverKind.make(driver),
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

const cursorWindow = (id: string, label: string, usedPercent: number) =>
  ({
    id,
    kind: "monthly",
    label,
    usedPercent,
    resetsAt,
  }) as const satisfies ServerProviderUsageWindow;

const onlyTable = (pool: LimitPool) => {
  const tables = limitAccountTables(pool);
  expect(tables).toHaveLength(1);
  return tables[0]!;
};

describe("limitAccountTables", () => {
  it("leads with the weekly, then Fable, then the session, leaving spend off", () => {
    const [pool] = collectLimitPools(
      [
        account("Claude2", 2, [session, { ...weekly, usedPercent: 50 }, fable, spend]),
        account("Claude", 1, [session, weekly, { ...fable, usedPercent: 60 }]),
      ],
      now,
    );
    const table = onlyTable(pool!);

    expect(table.columns.map((column) => column.id)).toEqual([
      "seven_day",
      "seven_day_fable",
      "five_hour",
    ]);
    expect(
      table.rows.map((row) => [
        row.account.key,
        row.cells.map((cell) => cell?.member.window.usedPercent),
      ]),
    ).toEqual([
      ["Claude", [20, 60, 10]],
      ["Claude2", [50, 60, 10]],
    ]);
  });

  it("puts Codex's weekly ahead of its session and monthly credit limit", () => {
    const [pool] = collectLimitPools(
      [
        account(
          "Codex",
          1,
          [
            { ...session, id: "primary" },
            { ...weekly, id: "secondary" },
            { id: "individual", kind: "monthly", label: "Monthly credit limit", usedPercent: 5 },
          ],
          "codex",
        ),
      ],
      now,
    );

    expect(onlyTable(pool!).columns.map((column) => column.kind)).toEqual([
      "weekly",
      "session",
      "monthly",
    ]);
  });

  it("leads with the first window when a provider has no weekly", () => {
    const [pool] = collectLimitPools(
      [
        account(
          "Cursor",
          1,
          [
            cursorWindow("apiPercentUsed", "Other Models", 40),
            cursorWindow("autoPercentUsed", "Cursor Models", 30),
            cursorWindow("totalPercentUsed", "Overall", 35),
          ],
          "cursor",
        ),
      ],
      now,
    );

    expect(onlyTable(pool!).columns.map((column) => column.id)).toEqual([
      "autoPercentUsed",
      "apiPercentUsed",
    ]);
  });

  it("leaves a cell empty where an account does not report that window", () => {
    const [pool] = collectLimitPools(
      [account("Claude", 1, [session, weekly, fable]), account("Claude2", 2, [weekly])],
      now,
    );

    expect(onlyTable(pool!).rows.map((row) => row.cells.map(Boolean))).toEqual([
      [true, true, true],
      [true, false, false],
    ]);
  });

  it("carries the pool's member, so a spent weekly blocks the session", () => {
    const [pool] = collectLimitPools(
      [
        account("Claude", 1, [
          { ...session, usedPercent: 40 },
          { ...weekly, usedPercent: 100, resetsAt: "2026-09-04T12:00:00.000Z" },
        ]),
      ],
      now,
    );
    const [weeklyCell, sessionCell] = onlyTable(pool!).rows[0]!.cells;

    expect(weeklyCell?.member.refillPercent).toBe(100);
    expect(sessionCell?.member.window.usedPercent).toBe(100);
    expect(sessionCell?.member.refillPercent).toBe(100);
  });

  it("gives each allowance Antigravity meters apart its own table, Gemini's first", () => {
    const antigravity = (id: string, kind: "session" | "weekly", label: string) =>
      ({
        id,
        kind,
        label,
        usedPercent: 25,
        resetsAt,
        windowDurationMins: kind === "session" ? 300 : 7 * 24 * 60,
      }) as const satisfies ServerProviderUsageWindow;
    const [pool] = collectLimitPools(
      [
        account(
          "Antigravity",
          1,
          [
            antigravity("3p-5h", "session", "Claude and GPT models · 5-hour"),
            antigravity("gemini-5h", "session", "Gemini Models · 5-hour"),
            antigravity("gemini-weekly", "weekly", "Gemini Models · Weekly"),
            antigravity("3p-weekly", "weekly", "Claude and GPT models · Weekly"),
          ],
          "antigravity",
        ),
      ],
      now,
    );
    const tables = limitAccountTables(pool!);

    expect(
      tables.map((table) => [
        table.group,
        table.columns.map((column) => limitColumnLabel(pool!, column)),
      ]),
    ).toEqual([
      ["Gemini Models", ["Weekly", "5h"]],
      ["Claude and GPT models", ["Weekly", "5h"]],
    ]);
    expect(tables[0]!.columns.map((column) => limitSpokenColumnLabel(pool!, column))).toEqual([
      "Weekly",
      "5-hour",
    ]);
  });
});

describe("limitAccountCard", () => {
  const antigravity = (
    id: string,
    kind: "session" | "weekly",
    label: string,
    usedPercent: number,
  ) =>
    ({
      id,
      kind,
      label,
      usedPercent,
      resetsAt,
      windowDurationMins: kind === "session" ? 300 : 7 * 24 * 60,
    }) as const satisfies ServerProviderUsageWindow;

  it("lists each allowance as rows of its own under the limits they share by name", () => {
    const [pool] = collectLimitPools(
      [
        account(
          "Antigravity",
          1,
          [
            antigravity("gemini-weekly", "weekly", "Gemini Models · Weekly", 40),
            antigravity("gemini-5h", "session", "Gemini Models · 5-hour", 10),
            antigravity("3p-5h", "session", "Claude and GPT models · 5-hour", 0),
            antigravity("3p-weekly", "weekly", "Claude and GPT models · Weekly", 0),
          ],
          "antigravity",
        ),
        account(
          "Antigravity2",
          2,
          [antigravity("gemini-weekly", "weekly", "Gemini Models · Weekly", 70)],
          "antigravity",
        ),
      ],
      now,
    );
    const card = limitAccountCard(pool!)!;

    expect(card.columns.map((column) => limitColumnLabel(pool!, column))).toEqual(["Weekly", "5h"]);
    expect(
      card.rows.map((row) => [
        row.group,
        row.account.key,
        row.cells.map((cell) => cell && [cell.column.id, cell.member.window.usedPercent]),
      ]),
    ).toEqual([
      [
        "Gemini Models",
        "Antigravity",
        [
          ["gemini-weekly", 40],
          ["gemini-5h", 10],
        ],
      ],
      ["Gemini Models", "Antigravity2", [["gemini-weekly", 70], null]],
      [
        "Claude and GPT models",
        "Antigravity",
        [
          ["3p-weekly", 0],
          ["3p-5h", 0],
        ],
      ],
      ["Claude and GPT models", "Antigravity2", [null, null]],
    ]);
  });

  it("is a provider's one table when it meters everything together", () => {
    const [pool] = collectLimitPools([account("Claude", 1, [session, weekly, fable])], now);

    expect(limitAccountCard(pool!)).toEqual(onlyTable(pool!));
  });
});

describe("limitColumnLabel", () => {
  const headings = (accounts: LimitAccount[]) => {
    const [pool] = collectLimitPools(accounts, now);
    return onlyTable(pool!).columns.map((column) => limitColumnLabel(pool!, column));
  };

  it("names a model's share by the model and the session by its length", () => {
    expect(headings([account("Claude", 1, [session, weekly, fable])])).toEqual([
      "Weekly",
      "Fable",
      "5h",
    ]);
  });

  it("reads the session aloud by its own name, not its length", () => {
    const [pool] = collectLimitPools([account("Claude", 1, [session, weekly, fable])], now);
    expect(onlyTable(pool!).columns.map((column) => limitSpokenColumnLabel(pool!, column))).toEqual(
      ["Weekly", "Fable", "Session"],
    );
  });

  it("keeps the session's length when a spent weekly blocks it", () => {
    expect(
      headings([
        account("Claude", 1, [
          session,
          { ...weekly, usedPercent: 100, resetsAt: "2026-09-04T12:00:00.000Z" },
        ]),
      ]),
    ).toEqual(["Weekly", "5h"]);
  });

  it("shortens a monthly limit to Monthly", () => {
    expect(
      headings([
        account(
          "Codex",
          1,
          [
            { ...weekly, id: "secondary" },
            { id: "individual", kind: "monthly", label: "Monthly credit limit", usedPercent: 5 },
          ],
          "codex",
        ),
      ]),
    ).toEqual(["Weekly", "Monthly"]);
  });

  it("uses Cursor's names, and none for its lone overall limit", () => {
    expect(
      headings([
        account(
          "Cursor",
          1,
          [
            cursorWindow("autoPercentUsed", "Cursor Models", 30),
            cursorWindow("apiPercentUsed", "Other Models", 40),
          ],
          "cursor",
        ),
      ]),
    ).toEqual(["Cursor Models", "Other Models"]);
    expect(
      headings([account("Cursor", 1, [cursorWindow("totalPercentUsed", "Overall", 35)], "cursor")]),
    ).toEqual([null]);
  });
});

describe("limitRowLabels", () => {
  const gemini = {
    id: "gemini-weekly",
    kind: "weekly",
    label: "Gemini Models · Weekly",
    usedPercent: 40,
    resetsAt,
  } as const satisfies ServerProviderUsageWindow;
  const thirdParty = { ...gemini, id: "3p-weekly", label: "Claude and GPT models · Weekly" };
  const labels = (accounts: LimitAccount[]) => {
    const [pool] = collectLimitPools(accounts, now);
    return limitAccountCard(pool!)!.rows.map((row) => limitRowLabels(pool!, row, "Antigravity"));
  };

  it("leaves a provider's only account unnamed, and reads an allowance by its own name", () => {
    expect(labels([account("Antigravity", 1, [gemini, thirdParty], "antigravity")])).toEqual([
      { name: null, spoken: "Gemini Models" },
      { name: null, spoken: "Claude and GPT models" },
    ]);
  });

  it("names each of several accounts by number, and reads the allowance after it", () => {
    expect(
      labels([account("a", 1, [gemini], "antigravity"), account("b", 2, [gemini], "antigravity")]),
    ).toEqual([
      { name: "Account 1", spoken: "Account 1 Gemini Models" },
      { name: "Account 2", spoken: "Account 2 Gemini Models" },
    ]);
  });

  it("falls back from the account's number to its name, the provider, then email initials", () => {
    const base = account("Claude", 1, [weekly]);
    expect(limitAccountLabel({ ...base, accountNumber: null }, "Claude")).toBe("Claude");
    expect(
      limitAccountLabel({ ...base, accountNumber: null, displayName: null }, "Claude Code"),
    ).toBe("Claude Code");
    expect(
      limitAccountLabel(
        { ...base, accountNumber: null, displayName: null, email: "ada@example.com" },
        "Claude Code",
      ),
    ).toBe("AE");
  });
});

describe("limitCellSpokenLabel", () => {
  const [pool] = collectLimitPools(
    [account("Claude", 1, [{ ...weekly, windowDurationMins: 7 * 24 * 60 }, session])],
    now,
  );
  const table = limitAccountCard(pool!)!;
  const spoken = (index: number, lead: boolean) => {
    const cell = table.rows[0]!.cells[index]!;
    return limitCellSpokenLabel({
      pool: pool!,
      column: cell.column,
      name: "Claude",
      window: cell.member.window,
      lead,
      now,
    });
  };

  it("reads the lead limit with its pace and the rest without", () => {
    expect(spoken(0, true)).toBe("Claude, Weekly: 80% left, Under pace, resets in 3d 0h");
    expect(spoken(1, false)).toBe("Claude, Session: 90% left, resets in 2h 0m");
  });
});
