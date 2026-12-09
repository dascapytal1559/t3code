import "~/index.css";

import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { startClockWake } from "../../hooks/useNowMinute";
import { UsageLimitsSection } from "./UsageLimits";

const checkedAt = "2026-11-07T00:00:00.000Z";
// Four of the week's seven days have run, so 60% used is on pace; a day later it is under.
const now = Date.parse(checkedAt);

const claude: ServerProvider = {
  instanceId: ProviderInstanceId.make("Claude"),
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: "Claude",
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated", email: "a@example.com" },
  checkedAt,
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt,
    windows: [
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 60,
        resetsAt: "2026-11-10T00:00:00.000Z",
        windowDurationMins: 10_080,
      },
    ],
  },
};

// A test that swaps the providers or the direction puts them back when it ends.
const state = vi.hoisted(() => ({
  providers: null as ServerProvider[] | null,
  showUsed: false,
}));

vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () =>
    new Map([
      [
        EnvironmentId.make("local"),
        {
          entry: { target: { label: "Local" } },
          serverConfig: { providers: state.providers ?? [claude] },
        },
      ],
    ]),
}));

// The atom mock above answers every atom with the map, so the direction is mocked on its own.
vi.mock("../../state/presentation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/presentation")>()),
  useLimitsShowUsed: () => state.showUsed,
}));

const ui = () => <UsageLimitsSection selectedEnvironmentIds={null} hiddenProviders={new Set()} />;

/** The weekly row names its pace and reset, which both follow the clock. */
const weeklyRow = (screen: Awaited<ReturnType<typeof render>>, pace: string, resetsIn: string) =>
  screen.getByRole("button", {
    name: `Account 1, Weekly: 40% left, ${pace}, resets in ${resetsIn}`,
  });

describe("UsageLimitsSection", () => {
  it("moves pace and the reset countdown as time passes, while the page stays open", async () => {
    using _timers = fakeTimers({ now });
    await using screen = await render(ui());
    expect(weeklyRow(screen, "On pace", "3d 0h").query()).not.toBeNull();

    // A day later, five of the seven days have run.
    await act(() => vi.advanceTimersByTime(24 * 60 * 60_000));
    expect(weeklyRow(screen, "Under pace", "2d 0h").query()).not.toBeNull();
  });

  it("catches up at once when the window is shown again after sleep", async () => {
    // Timers stall while the machine sleeps; only the wall clock moves on.
    using _timers = fakeTimers({ now });
    using _wake = { [Symbol.dispose]: startClockWake() };
    await using screen = await render(ui());
    expect(weeklyRow(screen, "On pace", "3d 0h").query()).not.toBeNull();

    vi.setSystemTime(now + 24 * 60 * 60_000);
    await act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(weeklyRow(screen, "Under pace", "2d 0h").query()).not.toBeNull();
  });

  it("says quotas instead of limits while Show quota as used is on", async () => {
    using _timers = fakeTimers({ now });
    using _state = {
      [Symbol.dispose]: () => {
        state.providers = null;
        state.showUsed = false;
      },
    };
    const unread = { ...claude, usageLimits: { checkedAt, windows: [] } };
    state.providers = [unread];
    await using screen = await render(ui());
    await expect.element(screen.getByText("Claude: No limits reported.")).toBeVisible();

    state.showUsed = true;
    await screen.rerender(ui());
    await expect.element(screen.getByText("Claude: No quotas reported.")).toBeVisible();

    state.providers = [];
    await screen.rerender(ui());
    await expect
      .element(
        screen.getByText("No provider on the selected environments reports subscription quotas."),
      )
      .toBeVisible();
  });
});
