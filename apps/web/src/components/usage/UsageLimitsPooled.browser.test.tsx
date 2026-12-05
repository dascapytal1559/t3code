import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

describe("UsageLimitsPooled ChatGPT usage card", () => {
  it("names the managed connections it covers", async () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("chatgpt_work", "ChatGPT Work"),
              managedChatGpt("chatgpt_personal", "ChatGPT Personal"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    await expect
      .element(screen.getByText("ChatGPT Work on Desk, ChatGPT Personal on Desk"))
      .toBeVisible();
    await expect
      .element(screen.getByText("View usage in ChatGPT with your connected account."))
      .toBeVisible();
  });
});

describe("UsageLimitsPooled account rows", () => {
  function codex(instanceId: string, weekly: number, resets?: number): ServerProvider {
    return {
      ...managedChatGpt(instanceId, instanceId),
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "primary",
            label: "Session",
            kind: "session",
            usedPercent: 40,
            resetsAt: "2026-10-25T18:00:00.000Z",
            windowDurationMins: 300,
          },
          {
            id: "secondary",
            label: "Weekly",
            kind: "weekly",
            usedPercent: 100 - weekly,
            resetsAt: "2026-10-27T16:00:00.000Z",
          },
        ],
        ...(resets === undefined ? {} : { resetCredits: { availableCount: resets } }),
      },
    };
  }
  const presentationsOf = (providers: ServerProvider[]) =>
    new Map([
      [
        EnvironmentId.make("desk"),
        { entry: { target: { label: "Desk" } }, serverConfig: { providers } },
      ],
    ]);

  it("lists each account under the limit headings, with its lead figure and reset", async () => {
    await using screen = await render(
      <UsageLimitsPooled
        presentations={presentationsOf([codex("Work", 81), codex("Personal", 46)])}
        now={Date.parse(checkedAt)}
      />,
    );

    await expect.element(screen.getByText("Weekly", { exact: true })).toBeVisible();
    // The heading and each row size a side column with a hidden copy of its heading.
    await expect.element(screen.getByText("5h", { exact: true }).nth(1)).toBeVisible();
    await expect.element(screen.getByText("Account 1", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Account 2", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("81%", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Account 2, Weekly: 81% left, resets in 2d 0h" }))
      .toHaveTextContent("Account 2resets in 2d 0h81%");
  });

  it("shows a lone account's reset without a name", async () => {
    await using screen = await render(
      <UsageLimitsPooled
        presentations={presentationsOf([codex("Work", 81)])}
        now={Date.parse(checkedAt)}
      />,
    );

    await expect.element(screen.getByText("81%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Account 1", { exact: true })).not.toBeInTheDocument();
  });

  it("counts an account's resets on every limit they refill, and no others", async () => {
    await using screen = await render(
      <UsageLimitsPooled
        presentations={presentationsOf([codex("Work", 81, 2), codex("Personal", 46)])}
        now={Date.parse(checkedAt)}
      />,
    );

    await expect
      .element(
        screen.getByRole("button", {
          name: "Account 2, Weekly: 81% left, resets in 2d 0h, 2 reset credits banked",
        }),
      )
      .toBeVisible();
    await expect
      .element(
        screen.getByRole("button", {
          name: /^Account 2, Session: 60% left.*, 2 reset credits banked$/,
        }),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: /^Account 1, Weekly: 46% left/ }))
      .not.toHaveAccessibleName(/reset credits? banked/);
  });

  it("puts an account's reset ticket right after when its lead limit resets", async () => {
    await using screen = await render(
      <UsageLimitsPooled
        presentations={presentationsOf([codex("Work", 81, 2), codex("Personal", 46)])}
        now={Date.parse(checkedAt)}
      />,
    );

    const row = screen.getByRole("button", { name: /^Account 2, Weekly: 81% left/ });
    await expect.element(row).toHaveTextContent("Account 2resets in 2d 0h281%");
    const label = screen.getByText("resets in 2d 0h", { exact: true }).nth(1);
    const ticket = (await label.element()).nextElementSibling;
    expect(ticket?.querySelector("svg")).not.toBeNull();
    expect(ticket?.textContent).toBe("2");
    const labelBox = (await label.element()).getBoundingClientRect();
    const ticketBox = ticket!.getBoundingClientRect();
    const figureBox = (
      await screen.getByText("81%", { exact: true }).element()
    ).getBoundingClientRect();
    expect(ticketBox.left - labelBox.right).toBeLessThan(12);
    expect(figureBox.left - ticketBox.right).toBeGreaterThan(40);
    await expect
      .element(screen.getByRole("button", { name: /^Account 1, Weekly: 46% left/ }))
      .toHaveTextContent("Account 1resets in 2d 0h46%");
  });

  it("lists each allowance Antigravity meters apart as a row of one card", async () => {
    const window = (id: string, kind: "session" | "weekly", label: string) => ({
      id,
      kind,
      label,
      usedPercent: 30,
      resetsAt: "2026-10-27T16:00:00.000Z",
      windowDurationMins: kind === "session" ? 300 : 7 * 24 * 60,
    });
    // An untouched allowance reports no reset clock.
    const untouched = (id: string, kind: "session" | "weekly", label: string) => {
      const { resetsAt: _resetsAt, ...rest } = window(id, kind, label);
      return { ...rest, usedPercent: 0 };
    };
    const antigravity: ServerProvider = {
      ...managedChatGpt("antigravity", "Antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      usageLimits: {
        checkedAt,
        windows: [
          window("gemini-weekly", "weekly", "Gemini Models · Weekly"),
          window("gemini-5h", "session", "Gemini Models · 5-hour"),
          untouched("3p-weekly", "weekly", "Claude and GPT models · Weekly"),
          untouched("3p-5h", "session", "Claude and GPT models · 5-hour"),
        ],
      },
    };
    await using screen = await render(
      <UsageLimitsPooled
        presentations={presentationsOf([antigravity])}
        now={Date.parse(checkedAt)}
      />,
    );

    expect(screen.container.querySelectorAll("section")).toHaveLength(1);
    expect(screen.container.querySelectorAll("h2")).toHaveLength(1);
    await expect.element(screen.getByRole("heading", { name: "Antigravity" })).toBeVisible();
    // One heading line: each heading shows once, beside a hidden copy sizing its side column.
    await expect.element(screen.getByText("Weekly", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("5h", { exact: true }).nth(1)).toBeVisible();
    await expect
      .element(
        screen.getByRole("button", {
          name: /^Gemini Models, Weekly: 70% left, .*resets in 2d 0h$/,
        }),
      )
      .toHaveTextContent("Gemini Modelsresets in 2d 0h70%");
    await expect
      .element(screen.getByRole("button", { name: "Claude and GPT models, Weekly: 100% left" }))
      .toHaveTextContent("Claude and GPT models100%");
    await expect
      .element(screen.getByRole("button", { name: /^Gemini Models, 5-hour: 70% left/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Claude and GPT models, 5-hour: 100% left" }))
      .toBeVisible();
    // The allowance reads apart from an account's name, in the theme's info colour.
    const allowance = await screen.getByText("Gemini Models", { exact: true }).element();
    expect(allowance.className).toContain("text-info-foreground");
    expect(getComputedStyle(allowance).color).not.toBe(
      getComputedStyle(await screen.getByText("70%", { exact: true }).first().element()).color,
    );
  });
});

describe("UsageLimitsPooled card layout", () => {
  function weeklyOnly(instanceId: string, driver: string, left: number): ServerProvider {
    return {
      ...managedChatGpt(instanceId, instanceId),
      driver: ProviderDriverKind.make(driver),
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "seven_day",
            label: "Weekly",
            kind: "weekly",
            usedPercent: 100 - left,
            resetsAt: "2026-10-27T16:00:00.000Z",
            windowDurationMins: 7 * 24 * 60,
          },
        ],
      },
    };
  }
  // A short card, a tall one beside it, then two more short ones.
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: {
          providers: [
            weeklyOnly("Codex", "codex", 90),
            ...[1, 2, 3, 4].map((n) => weeklyOnly(`Claude${n}`, "claudeAgent", 20 * n)),
            weeklyOnly("Cursor", "cursor", 50),
            weeklyOnly("Kiro", "kiro", 60),
          ],
        },
      },
    ],
  ]);
  const cardBoxes = (container: HTMLElement) =>
    [...container.querySelectorAll("section")].map((card) => card.getBoundingClientRect());

  it("packs each card under the one above it, leaving no gap beside a taller card", async () => {
    await using screen = await render(
      <div style={{ width: 1000 }}>
        <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />
      </div>,
    );
    await expect.element(screen.getByText("Account 4", { exact: true })).toBeVisible();

    const cards = cardBoxes(screen.container);
    expect(new Set(cards.map((card) => Math.round(card.left))).size).toBe(2);
    const top = Math.min(...cards.map((card) => card.top));
    for (const card of cards) {
      if (Math.abs(card.top - top) < 1) continue;
      const above = cards.filter(
        (other) => Math.abs(other.left - card.left) < 1 && other.bottom <= card.top,
      );
      expect(card.top - Math.max(...above.map((other) => other.bottom))).toBeCloseTo(12, 0);
    }
  });

  it("stacks the cards in one column in their order where only one fits", async () => {
    await using screen = await render(
      <div style={{ width: 360 }}>
        <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />
      </div>,
    );
    await expect.element(screen.getByText("Account 4", { exact: true })).toBeVisible();

    const cards = cardBoxes(screen.container);
    expect(new Set(cards.map((card) => Math.round(card.left))).size).toBe(1);
    expect(cards.map((card) => card.top)).toEqual(
      cards.map((card) => card.top).toSorted((a, b) => a - b),
    );
  });
});
