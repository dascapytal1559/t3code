import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type NativeProps = {
  readonly children?: ReactNode;
  readonly accessibilityRole?: string;
  readonly accessibilityLabel?: string;
  readonly accessibilityState?: { readonly selected?: boolean };
  readonly onPress?: () => void;
};

vi.mock("react-native", () => ({
  Pressable: (props: NativeProps) => (
    <button
      type="button"
      role={props.accessibilityRole}
      aria-label={props.accessibilityLabel}
      aria-selected={props.accessibilityState?.selected}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  View: (props: NativeProps) => (
    <div role={props.accessibilityRole} aria-label={props.accessibilityLabel}>
      {props.children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./usageInk", () => ({
  useUsageInk: () => ({ track: "#eee", thumb: "#fff", trackLabel: "#666" }),
}));

import { UsageSwitch } from "./UsageSwitch";

it("marks the chosen option, reads short labels out in full, and reports a new choice", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const onSelect = vi.fn();
  act(() =>
    root.render(
      <UsageSwitch
        options={[
          { value: 7, label: "7d", accessibilityLabel: "Past 7 days" },
          { value: 30, label: "30d", accessibilityLabel: "Past 30 days" },
        ]}
        selected={30}
        onSelect={onSelect}
        accessibilityLabel="Usage period"
      />,
    ),
  );
  const [week, month] = [...container.querySelectorAll("button")];

  expect(container.querySelector('[aria-label="Usage period"]')).not.toBeNull();
  expect([week!.getAttribute("aria-label"), week!.textContent]).toEqual(["Past 7 days", "7d"]);
  expect(week!.getAttribute("aria-selected")).toBe("false");
  expect(month!.getAttribute("aria-selected")).toBe("true");

  act(() => week!.click());
  expect(onSelect).toHaveBeenCalledWith(7);
});
