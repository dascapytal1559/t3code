import { EnvironmentId, ProviderDriverKind } from "@t3tools/contracts";
import { collectLimitPools, type LimitAccount } from "@t3tools/shared/usageLimits";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type NativeProps = {
  readonly children?: ReactNode;
  readonly accessibilityLabel?: string;
  readonly onPress?: () => void;
};

const navigate = vi.hoisted(() => vi.fn());
const direction = vi.hoisted(() => ({ showUsed: false }));

vi.mock("react-native", () => ({
  Pressable: (props: NativeProps) => (
    <button type="button" aria-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
  View: (props: NativeProps) => <div>{props.children}</div>,
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate }) }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({}) }));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: () => null }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {},
  useLimitsShowUsed: () => direction.showUsed,
}));
vi.mock("../../native/v5-workspace-context", async () => ({
  NativeWorkspaceTabActivityContext: (await import("react")).createContext(null),
}));
vi.mock("../home/home-route-visibility", () => ({ useAtomValueWhileVisible: () => new Map() }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("./UsageLimitsSection", () => ({ ResetCredits: () => null }));
vi.mock("./usageProviders", () => ({
  limitsDriverLabel: () => "Antigravity",
  usageProviderKind: () => "antigravity",
  useProviderColors: () => ({}),
}));

import { ProviderLimitCard, UsageLimitsSection } from "./UsageLimitsPooled";

const now = Date.parse("2026-09-03T12:00:00.000Z");
const window = (id: string, kind: "session" | "weekly", label: string, usedPercent: number) => ({
  id,
  kind,
  label,
  usedPercent,
  resetsAt: "2026-09-06T12:00:00.000Z",
});
const antigravity: LimitAccount = {
  key: "antigravity",
  driver: ProviderDriverKind.make("antigravity"),
  displayName: "Antigravity",
  email: undefined,
  plan: undefined,
  accentColor: undefined,
  providerOrder: 1,
  accountNumber: null,
  environments: [],
  sourceLabel: null,
  checkedBy: EnvironmentId.make("env-a"),
  redeem: null,
  limits: {
    checkedAt: "2026-09-03T11:00:00.000Z",
    windows: [
      window("gemini-weekly", "weekly", "Gemini Models · Weekly", 40),
      window("gemini-5h", "session", "Gemini Models · 5-hour", 10),
      window("3p-weekly", "weekly", "Claude and GPT models · Weekly", 0),
      window("3p-5h", "session", "Claude and GPT models · 5-hour", 0),
    ],
  },
};

it("lists each Antigravity allowance as rows of one card, each opening its own limit", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const [pool] = collectLimitPools([antigravity], now);
  act(() =>
    root.render(<ProviderLimitCard pool={pool!} color="#000" now={now} environmentIds={null} />),
  );

  expect(container.textContent).toContain("Gemini Models");
  expect(container.textContent).toContain("Claude and GPT models");
  const labels = [...container.querySelectorAll("button")].map((button) =>
    button.getAttribute("aria-label"),
  );
  expect(labels).toEqual([
    "Gemini Models, Weekly: 60% left, resets in 3d 0h",
    "Gemini Models, 5-hour: 90% left, resets in 3d 0h",
    "Claude and GPT models, Weekly: 100% left, resets in 3d 0h",
    "Claude and GPT models, 5-hour: 100% left, resets in 3d 0h",
  ]);

  act(() => container.querySelectorAll("button")[3]!.click());
  expect(navigate).toHaveBeenCalledWith("SettingsUsageAccount", {
    accountKey: "antigravity",
    windowId: "3p-5h",
    windowKind: "session",
    environmentIds: null,
  });
});

it("says quotas instead of limits while Show quota as used is on", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  using _direction = { [Symbol.dispose]: () => (direction.showUsed = false) };
  const section = (failedLabels: readonly string[]) => (
    <UsageLimitsSection
      now={now}
      width={400}
      failedLabels={failedLabels}
      selectedEnvironmentIds={null}
    />
  );

  act(() => root.render(section([])));
  expect(container.textContent).toContain("Select an environment to see limits.");
  act(() => root.render(section(["Codex"])));
  expect(container.textContent).toContain("Codex could not refresh limits.");

  direction.showUsed = true;
  act(() => root.render(section([])));
  expect(container.textContent).toContain("Select an environment to see quotas.");
  act(() => root.render(section(["Codex"])));
  expect(container.textContent).toContain("Codex could not refresh quotas.");
});
