import "~/index.css";

import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { startClockWake } from "../../hooks/useNowMinute";
import { SidebarProvider } from "../ui/sidebar";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { SidebarUsageMini } from "./SidebarUsageMini";

const state = vi.hoisted(() => ({
  presentations: new Map() as LimitPresentations,
  todayTokens: null as number | null,
  showUsed: false,
  listeners: new Set<() => void>(),
  navigate: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => state.navigate,
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  };
  return {
    ...(await importOriginal<typeof import("@effect/atom-react")>()),
    useAtomValue: () => useSyncExternalStore(subscribe, () => state.presentations),
  };
});
vi.mock("../../state/usage", () => ({ useTodayUsageTokens: () => state.todayTokens }));
// The atom mock above answers every atom with the map, so the direction is mocked on its own.
vi.mock("../../state/presentation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/presentation")>()),
  useLimitsShowUsed: () => state.showUsed,
}));

const checkedAt = "2026-11-06T00:00:00.000Z";
const resetsAt = "2026-11-10T00:00:00.000Z";
// Four of the weekly window's seven days have run, so 43% of it is left.
const now = Date.parse("2026-11-07T00:00:00.000Z");

function window(id: string, label: string, usedPercent: number): ServerProviderUsageWindow {
  return {
    id,
    kind: id === "five_hour" ? "session" : "weekly",
    label,
    usedPercent,
    resetsAt,
    windowDurationMins: id === "five_hour" ? 300 : 10_080,
  };
}

function provider(
  instanceId: string,
  driver: "codex" | "claudeAgent" | "acpRegistry" | "antigravity",
  email: string,
  windows: ServerProviderUsageWindow[],
): ServerProvider {
  return {
    ...(driver === "acpRegistry" ? { usageDriver: ProviderDriverKind.make("grok") } : {}),
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    displayName: instanceId,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated", email },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt, windows },
  };
}

const codex = provider("Codex", "codex", "a@example.com", [window("weekly", "Weekly", 8)]);

function setup(
  providers: ServerProvider[] | null,
  savedInstanceIds: readonly string[] = [],
  todayTokens: number | null = null,
) {
  state.todayTokens = todayTokens;
  state.showUsed = false;
  saveUsagePagePreferences({ metric: "limits", windowDays: 30, hiddenProviders: [] });
  const providerInstances = Object.fromEntries(
    savedInstanceIds.map((id) => [id, { driver: ProviderDriverKind.make("claudeAgent") }]),
  ) as ServerSettings["providerInstances"];
  state.presentations = new Map([
    [
      EnvironmentId.make("local"),
      {
        entry: { target: { label: "Local" } },
        serverConfig: providers === null ? null : { providers, settings: { providerInstances } },
      },
    ],
  ]);
}

/** A reading the server pushed, as the presentations atom delivers it. */
function push(providers: ServerProvider[]) {
  setup(providers);
  for (const listener of state.listeners) listener();
}

function textCenter(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const rect = range.getBoundingClientRect();
  return rect.left + rect.width / 2;
}

const summary = (screen: { readonly container: HTMLElement }) =>
  screen.container.querySelector("[data-sidebar-usage]")?.getAttribute("aria-label");

const ui = () => (
  <SidebarProvider defaultOpen>
    <SidebarUsageMini />
  </SidebarProvider>
);

describe("SidebarUsageMini", () => {
  it("shows nothing until an environment reports limits", async () => {
    setup(null);
    await using screen = await render(ui());
    expect(screen.container.querySelector("[data-sidebar-usage]")).toBeNull();
  });

  it("opens Usage on the Limits tab, keeping the other saved choices", async () => {
    using _timers = fakeTimers({ now });
    setup([codex]);
    saveUsagePagePreferences({ metric: "tokens", windowDays: 7, hiddenProviders: [] });
    await using screen = await render(ui());
    await screen.getByRole("button", { name: /^Usage: / }).click();
    expect(state.navigate).toHaveBeenCalledWith({ to: "/usage" });
    expect(readUsagePagePreferences()).toEqual({
      metric: "limits",
      windowDays: 7,
      hiddenProviders: [],
    });
  });

  it("shows today's tokens above the limit bars, and on their own with no limits", async () => {
    using _timers = fakeTimers({ now });
    setup([codex], [], 12_400_000);
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", {
          name: "Usage: 12.4M tokens today, Codex 92% left, 43% of the window left",
        }),
      )
      .toBeVisible();
    const today = screen.container.querySelector("[data-usage-today]");
    expect(today?.textContent).toBe("12.4M tokens today");
    const card = screen.container.querySelector("[data-sidebar-usage]")?.getBoundingClientRect();
    if (!today || !card) throw new Error("Today's tokens or the usage card missing.");
    expect(textCenter(today)).toBeCloseTo(card.left + card.width / 2, 0);
    expect(today?.nextElementSibling?.querySelector("[data-usage-segment]")).not.toBeNull();
  });

  it("shows today's tokens when no environment reports limits", async () => {
    setup(null, [], 0);
    await using screen = await render(ui());
    await expect
      .element(screen.getByRole("button", { name: "Usage: 0 tokens today" }))
      .toBeVisible();
    expect(screen.container.querySelector("[data-usage-segment]")).toBeNull();
  });

  it("shows the registry's Grok agent, and leaves it out when Grok is muted", async () => {
    using _timers = fakeTimers({ now });
    setup([provider("GrokBuild", "acpRegistry", "g@example.com", [window("weekly", "Weekly", 9)])]);
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", { name: "Usage: GrokBuild 91% left, 43% of the window left" }),
      )
      .toBeVisible();

    await act(() =>
      saveUsagePagePreferences({ metric: "limits", windowDays: 30, hiddenProviders: ["grok"] }),
    );
    await expect.poll(() => screen.container.querySelector("[data-sidebar-usage]")).toBeNull();
  });

  it("leaves out a provider muted on the Usage page, and brings it back when unmuted", async () => {
    using _timers = fakeTimers({ now });
    setup([
      codex,
      provider("Claude", "claudeAgent", "b@example.com", [window("seven_day", "Weekly", 47)]),
    ]);
    saveUsagePagePreferences({ metric: "limits", windowDays: 30, hiddenProviders: ["codex"] });
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", { name: "Usage: Claude 53% left, 43% of the window left" }),
      )
      .toBeVisible();

    await act(() =>
      saveUsagePagePreferences({ metric: "limits", windowDays: 30, hiddenProviders: [] }),
    );
    await expect
      .element(
        screen.getByRole("button", {
          name: "Usage: Codex 92% left, 43% of the window left, Claude 53% left, 43% of the window left",
        }),
      )
      .toBeVisible();
  });

  it("draws each account of a provider as its own weekly bar and skips session and model rows", async () => {
    using _timers = fakeTimers({ now });
    setup([
      provider("Claude", "claudeAgent", "one@example.com", [
        window("five_hour", "Session", 50),
        window("seven_day", "Weekly", 91),
        window("seven_day_fable", "Weekly · Fable", 47),
      ]),
      provider("Claude2", "claudeAgent", "two@example.com", [
        window("five_hour", "Session", 10),
        window("seven_day", "Weekly", 3),
        window("seven_day_fable", "Weekly · Fable", 6),
      ]),
    ]);
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", {
          name: "Usage: Claude 9% left, 43% of the window left, Claude2 97% left, 43% of the window left",
        }),
      )
      .toBeVisible();
    expect(screen.container.querySelectorAll("[data-usage-segment]")).toHaveLength(2);
  });

  it.each([
    [["Claude", "Claude2", "Claude3"], "Claude, Claude2, Claude3"],
    [["Claude2", "Claude", "Claude3"], "Claude2, Claude, Claude3"],
  ])(
    "lists a provider's accounts as the providers tab saves them (%j), whatever order they reset in",
    async (saved, expected) => {
      using _timers = fakeTimers({ now });
      const resetting = (usedPercent: number, resetsAt: string): ServerProviderUsageWindow => ({
        ...window("seven_day", "Weekly", usedPercent),
        resetsAt,
      });
      // Claude3 resets first and Claude last, so a soonest-reset order would reverse them.
      setup(
        [
          provider("Claude3", "claudeAgent", "three@example.com", [
            resetting(79, "2026-11-10T00:00:00.000Z"),
          ]),
          provider("Claude", "claudeAgent", "one@example.com", [
            resetting(0, "2026-11-12T00:00:00.000Z"),
          ]),
          provider("Claude2", "claudeAgent", "two@example.com", [
            resetting(95, "2026-11-11T00:00:00.000Z"),
          ]),
        ],
        saved,
      );
      await using screen = await render(ui());
      const summary = screen.getByRole("button", { name: /^Usage: / });
      await expect.element(summary).toBeVisible();
      const label = (await summary.element()).getAttribute("aria-label") ?? "";
      expect([...label.matchAll(/(Claude\d*) \d+% left/g)].map((match) => match[1])).toEqual(
        expected.split(", "),
      );
    },
  );

  it("marks where even spending would be on each account's own clock", async () => {
    using _timers = fakeTimers({ now });
    // The test page has no stylesheet, so the bar has no width and the pace mark would be hidden.
    using _bar = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 6));
    // The second account's window started a day later, so it is 3 of 7 days in: 57% left.
    const later: ServerProviderUsageWindow = {
      ...window("seven_day", "Weekly", 3),
      resetsAt: "2026-11-11T00:00:00.000Z",
    };
    setup([
      provider("Claude", "claudeAgent", "one@example.com", [window("seven_day", "Weekly", 91)]),
      provider("Claude2", "claudeAgent", "two@example.com", [later]),
    ]);
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", {
          name: "Usage: Claude 9% left, 43% of the window left, Claude2 97% left, 57% of the window left",
        }),
      )
      .toBeVisible();
    const marks = [...screen.container.querySelectorAll<HTMLElement>("[data-usage-pace]")];
    expect(marks.map((mark) => mark.style.left)).toEqual([
      expect.stringContaining("43%"),
      expect.stringContaining("57%"),
    ]);
  });

  it("counts up with Show quota as used: figures, fills and pace marks read as used", async () => {
    using _timers = fakeTimers({ now });
    using _bar = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 6));
    setup([
      provider("Claude", "claudeAgent", "one@example.com", [window("seven_day", "Weekly", 91)]),
    ]);
    state.showUsed = true;
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", {
          name: "Usage: Claude 91% used, 57% of the window elapsed",
        }),
      )
      .toBeVisible();
    const fill = screen.container.querySelector<HTMLElement>("[data-usage-segment] span span");
    expect(fill?.style.width).toBe("91%");
    const mark = screen.container.querySelector<HTMLElement>("[data-usage-pace]");
    expect(mark?.style.left).toContain("57%");
  });

  it("follows Antigravity's Gemini models allowance, not its Claude and GPT one", async () => {
    using _timers = fakeTimers({ now });
    using _bar = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 6));
    // An untouched Claude and GPT allowance reports no reset clock, so it has no pace to mark.
    const { resetsAt: _resetsAt, ...untouched } = window(
      "3p-weekly",
      "Claude and GPT models · Weekly",
      0,
    );
    setup([
      provider("Antigravity", "antigravity", "a@example.com", [
        untouched,
        window("gemini-weekly", "Gemini Models · Weekly", 60),
        { ...window("gemini-5h", "Gemini Models · 5-hour", 10), kind: "session" },
      ]),
    ]);
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", {
          name: "Usage: Antigravity 40% left, 43% of the window left",
        }),
      )
      .toBeVisible();
    expect(screen.container.querySelectorAll("[data-usage-segment]")).toHaveLength(1);
    expect(screen.container.querySelector<HTMLElement>("[data-usage-pace]")?.style.left).toContain(
      "43%",
    );
  });

  it("moves the pace mark as the week runs, without a remount", async () => {
    using _timers = fakeTimers({ now });
    using _bar = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 6));
    setup([codex]);
    await using screen = await render(ui());
    expect(summary(screen)).toBe("Usage: Codex 92% left, 43% of the window left");

    // A day later, five of the seven days have run.
    await act(() => vi.advanceTimersByTime(24 * 60 * 60_000));
    expect(summary(screen)).toBe("Usage: Codex 92% left, 29% of the window left");
    expect(screen.container.querySelector<HTMLElement>("[data-usage-pace]")?.style.left).toContain(
      "29%",
    );
  });

  it("catches the pace up at once when the window is shown again after sleep", async () => {
    // Timers stall while the machine sleeps; only the wall clock moves on.
    using _timers = fakeTimers({ now });
    using _wake = { [Symbol.dispose]: startClockWake() };
    setup([codex]);
    await using screen = await render(ui());
    expect(summary(screen)).toBe("Usage: Codex 92% left, 43% of the window left");

    vi.setSystemTime(now + 24 * 60 * 60_000);
    await act(() => globalThis.dispatchEvent(new Event("focus")));
    expect(summary(screen)).toBe("Usage: Codex 92% left, 29% of the window left");
  });

  it("shows a pushed reading without a reload", async () => {
    using _timers = fakeTimers({ now });
    setup([codex]);
    await using screen = await render(ui());
    await expect
      .element(
        screen.getByRole("button", { name: "Usage: Codex 92% left, 43% of the window left" }),
      )
      .toBeVisible();

    await act(() =>
      push([provider("Codex", "codex", "a@example.com", [window("weekly", "Weekly", 60)])]),
    );
    await expect
      .element(
        screen.getByRole("button", { name: "Usage: Codex 40% left, 43% of the window left" }),
      )
      .toBeVisible();
  });

  it("draws no mark for a window without a reset clock", async () => {
    using _timers = fakeTimers({ now });
    const { resetsAt: _resetsAt, ...clockless } = window("weekly", "Weekly", 8);
    setup([provider("Codex", "codex", "a@example.com", [clockless])]);
    await using screen = await render(ui());
    await expect
      .element(screen.getByRole("button", { name: "Usage: Codex 92% left" }))
      .toBeVisible();
    expect(screen.container.querySelector("[data-usage-pace]")).toBeNull();
  });
});
