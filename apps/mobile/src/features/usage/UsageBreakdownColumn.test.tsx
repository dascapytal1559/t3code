import type { BoxBand, BoxModel, UsageBreakdown } from "@t3tools/client-runtime/usage-breakdowns";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type NativeProps = {
  readonly children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
  readonly accessibilityRole?: string;
  readonly accessibilityLabel?: string;
  readonly accessibilityState?: { readonly expanded?: boolean; readonly checked?: boolean };
  readonly accessibilityElementsHidden?: boolean;
  readonly onPress?: () => void;
};
const childrenOf = ({ children }: NativeProps) =>
  typeof children === "function" ? children({ pressed: false }) : children;

vi.mock("react-native", () => ({
  Pressable: (props: NativeProps) => (
    <button
      type="button"
      role={props.accessibilityRole}
      aria-label={props.accessibilityLabel}
      aria-expanded={props.accessibilityState?.expanded}
      aria-checked={props.accessibilityState?.checked}
      onClick={props.onPress}
    >
      {childrenOf(props)}
    </button>
  ),
  View: (props: NativeProps) => (
    <div aria-label={props.accessibilityLabel} aria-hidden={props.accessibilityElementsHidden}>
      {childrenOf(props)}
    </div>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: NativeProps) => (
      <div aria-label={props.accessibilityLabel}>{childrenOf(props)}</div>
    ),
  },
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./usageInk", () => ({
  useUsageInk: () => ({ paint: () => "grey", emphasis: () => "black" }),
}));
vi.mock("./usageMotion", () => ({
  useFigureDim: () => ({}),
  useUsageMotion: () => ({ duration: () => 0, rowEnter: () => undefined }),
}));

import { UsageBreakdownColumn } from "./UsageBreakdownColumn";

const band = (key: string, label: string, costUsd: number): BoxBand => ({
  key,
  label,
  named: true,
  color: key,
  costUsd,
  totalTokens: costUsd * 1000,
});
const flat = (kind: UsageBreakdown, bands: readonly BoxBand[]): BoxModel => ({
  kind,
  groups: bands.map((entry) => ({ ...entry, children: [] })),
  valueAt: () => 0,
});
const models: Record<UsageBreakdown, BoxModel> = {
  provider: flat("provider", [band("claude", "Claude Code", 75), band("codex", "Codex", 25)]),
  device: {
    kind: "device",
    groups: [
      {
        ...band("computer", "Computer", 60),
        children: [band("direct", "Direct", 45), band("sent", "Orchestrated", 15)],
      },
      { ...band("phone", "Phone", 40), children: [] },
    ],
    valueAt: () => 0,
  },
  process: flat("process", []),
  work: flat("work", []),
  type: flat("type", []),
  speed: flat("speed", []),
};

function mount(props: Partial<Parameters<typeof UsageBreakdownColumn>[0]>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <UsageBreakdownColumn
        kinds={["provider", "device"]}
        open="provider"
        models={models}
        titleOf={(kind) => `Cost by ${kind}`}
        metric="cost"
        total={100}
        format={(value) => `$${value}`}
        openParentsOf={() => new Set()}
        onToggleParent={() => undefined}
        onOpen={() => undefined}
        extras={{}}
        footers={{}}
        dimmed={false}
        {...props}
      />,
    ),
  );
  const button = (label: string) => {
    const found = [...container.querySelectorAll("button")].find(
      (entry) => entry.getAttribute("aria-label") === label,
    );
    if (found === undefined) throw new Error(`No button labelled ${label}`);
    return found;
  };
  return {
    container,
    button,
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("draws the chart's split as a card of rows and folds every other box to a bar that opens it", () => {
  const onOpen = vi.fn();
  using screen = mount({ onOpen });

  const card = screen.container.querySelector('[aria-label="Cost by provider"]')!;
  expect(card.querySelector('[aria-label="Claude Code, $75, 75.0%"]')).not.toBeNull();
  expect(card.querySelector('[aria-label="Codex, $25, 25.0%"]')).not.toBeNull();

  const folded = screen.button("Cost by device");
  expect(folded.getAttribute("aria-expanded")).toBe("false");
  expect(folded.textContent).toBe("");
  act(() => folded.click());
  expect(onOpen).toHaveBeenCalledWith("device");
});

it("opens a parent row into its children and closes it from the same row", () => {
  const onToggleParent = vi.fn();
  using closed = mount({ open: "device", onToggleParent });
  const parent = closed.button("Computer, $60, 60.0%");
  expect(parent.getAttribute("aria-expanded")).toBe("false");
  expect(closed.container.textContent).not.toContain("Orchestrated");
  act(() => parent.click());
  expect(onToggleParent).toHaveBeenCalledWith("device", "computer");

  using opened = mount({ open: "device", openParentsOf: () => new Set(["computer"]) });
  expect(opened.button("Computer, $60, 60.0%").getAttribute("aria-expanded")).toBe("true");
  expect(opened.container.querySelector('[aria-label="Orchestrated, $15, 15.0%"]')).not.toBeNull();
  // A row that opens nothing is not a button.
  expect(() => opened.button("Phone, $40, 40.0%")).toThrow();
});

it("leaves a provider out of the totals from its row, and says so on the row", () => {
  const onToggle = vi.fn();
  using counted = mount({ extras: { provider: { codex: { excluded: false, onToggle } } } });
  const row = counted.button("Codex, $25, 25.0%");
  expect(row.getAttribute("role")).toBe("switch");
  expect(row.getAttribute("aria-checked")).toBe("true");
  act(() => row.click());
  expect(onToggle).toHaveBeenCalledOnce();

  using muted = mount({ extras: { provider: { codex: { excluded: true, onToggle } } } });
  const excluded = muted.button("Codex, $25, Excluded");
  expect(excluded.getAttribute("aria-checked")).toBe("false");
  expect(excluded.textContent).toContain("Excluded");
});
