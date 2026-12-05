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

  it("gives each allowance Antigravity meters apart its own card", async () => {
    const window = (id: string, kind: "session" | "weekly", label: string) => ({
      id,
      kind,
      label,
      usedPercent: 30,
      resetsAt: "2026-10-27T16:00:00.000Z",
      windowDurationMins: kind === "session" ? 300 : 7 * 24 * 60,
    });
    const antigravity: ServerProvider = {
      ...managedChatGpt("antigravity", "Antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      usageLimits: {
        checkedAt,
        windows: [
          window("gemini-weekly", "weekly", "Gemini Models · Weekly"),
          window("gemini-5h", "session", "Gemini Models · 5-hour"),
          window("3p-weekly", "weekly", "Claude and GPT models · Weekly"),
          window("3p-5h", "session", "Claude and GPT models · 5-hour"),
        ],
      },
    };
    await using screen = await render(
      <UsageLimitsPooled
        presentations={presentationsOf([antigravity])}
        now={Date.parse(checkedAt)}
      />,
    );

    await expect.element(screen.getByText("Gemini Models", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Claude and GPT models", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Weekly", { exact: true }).nth(1)).toBeVisible();
  });
});
