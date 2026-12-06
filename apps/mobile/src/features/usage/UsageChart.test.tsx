import { act, Children, isValidElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type MockConfigRecord = {
  readonly skipEntering?: boolean;
  readonly skipExiting?: boolean;
  readonly childCount: number;
  readonly childCollapsable?: boolean;
};

const { layoutConfigs } = vi.hoisted(() => ({
  layoutConfigs: [] as MockConfigRecord[],
}));

let configMounts = 0;
let configUnmounts = 0;

type NativeProps = {
  readonly children?: ReactNode;
  readonly collapsable?: boolean;
  readonly entering?: unknown;
  readonly exiting?: unknown;
};

vi.mock("react-native", () => ({
  PixelRatio: { get: () => 2 },
  Pressable: ({ children }: NativeProps) => <button type="button">{children}</button>,
  View: ({ children, collapsable }: NativeProps) => (
    <div data-collapsable={collapsable === undefined ? undefined : String(collapsable)}>
      {children}
    </div>
  ),
}));
vi.mock("react-native-gesture-handler", () => {
  const gesture = () => {
    const chain = {
      runOnJS: () => chain,
      activeOffsetX: () => chain,
      failOffsetY: () => chain,
      onStart: () => chain,
      onUpdate: () => chain,
      onEnd: () => chain,
    };
    return chain;
  };
  return {
    Gesture: { Pan: gesture, Tap: gesture, Exclusive: gesture },
    GestureDetector: ({ children }: NativeProps) => <>{children}</>,
  };
});
vi.mock("react-native-reanimated", async () => {
  const { useEffect } = await import("react");
  function LayoutAnimationConfig({
    skipEntering,
    skipExiting,
    children,
  }: {
    readonly skipEntering?: boolean;
    readonly skipExiting?: boolean;
    readonly children: ReactNode;
  }) {
    const childArray = Children.toArray(children);
    const onlyChild = childArray.length === 1 ? childArray[0] : null;
    const childCollapsable = isValidElement<{ collapsable?: boolean }>(onlyChild)
      ? onlyChild.props.collapsable
      : undefined;
    layoutConfigs.push({
      skipEntering,
      skipExiting,
      childCount: childArray.length,
      childCollapsable,
    });
    useEffect(() => {
      configMounts += 1;
      return () => {
        configUnmounts += 1;
      };
    }, []);
    return <div data-testid="layout-animation-config">{children}</div>;
  }
  return {
    default: {
      View: ({ children, entering, exiting }: NativeProps) => (
        <div
          data-has-entering={entering !== undefined ? "true" : undefined}
          data-has-exiting={exiting !== undefined ? "true" : undefined}
        >
          {children}
        </div>
      ),
    },
    LayoutAnimationConfig,
  };
});
vi.mock("react-native-svg", () => ({
  Svg: ({ children }: NativeProps) => <svg>{children}</svg>,
  Path: () => <path />,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: NativeProps) => <span>{children}</span>,
}));
vi.mock("./UsageChartAnnotations", () => ({ UsageChartAnnotations: () => null }));
vi.mock("./usageInk", () => ({
  useUsageInk: () => ({ track: "#eee" }),
}));
vi.mock("./usageMotion", () => ({
  useFigureDim: () => ({}),
  useUsageMotion: () => ({
    duration: () => 0,
    barsEnter: () => ({ type: "enter" }),
    barsExit: () => ({ type: "exit" }),
  }),
}));

import { UsageChart } from "./UsageChart";

const baseProps = {
  title: "Daily processed tokens over 30 days",
  caption: "Daily processed tokens by provider",
  scope: "tokens:2026-11-08:2026-12-07:day",
  periods: ["2026-12-06", "2026-12-07"],
  series: [{ key: "claude", label: "Claude Code", color: "#d97757" }],
  valueAt: () => 100,
  metric: "tokens" as const,
  hasActivity: true,
  axisLabel: (period: string) => period,
  readoutLabel: (period: string) => period,
  dimmed: false,
  barsKey: "provider:",
  barsChange: "switch" as const,
  annotations: [],
  height: 160,
};

beforeEach(() => {
  layoutConfigs.length = 0;
  configMounts = 0;
  configUnmounts = 0;
});

function mount(initialProps: Partial<Parameters<typeof UsageChart>[0]> = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (overrides: Partial<Parameters<typeof UsageChart>[0]> = {}) =>
    act(() => root.render(<UsageChart {...baseProps} {...initialProps} {...overrides} />));
  render();
  return {
    container,
    render,
    unmount: () => act(() => root.unmount()),
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("skips bar exiting animations on chart unmount and scope switches while preserving breakdown transitions", () => {
  using screen = mount();

  const configHost = screen.container.querySelector('[data-testid="layout-animation-config"]');
  expect(configHost).not.toBeNull();
  expect(configHost?.querySelector('[data-has-exiting="true"]')).not.toBeNull();
  expect(configHost?.querySelector('[data-has-entering="true"]')).not.toBeNull();
  expect(layoutConfigs.at(-1)).toEqual({
    skipEntering: true,
    skipExiting: true,
    childCount: 1,
    childCollapsable: false,
  });
  expect(configMounts).toBe(1);
  expect(configUnmounts).toBe(0);

  // Switching breakdowns within the same scope keeps LayoutAnimationConfig mounted so bar transitions still play.
  screen.render({ barsKey: "work:" });
  expect(configMounts).toBe(1);
  expect(configUnmounts).toBe(0);

  // Switching metric/window scope remounts LayoutAnimationConfig so old bars skip exiting even when barsKey changes too.
  screen.render({
    metric: "cost",
    scope: "cost:2026-11-08:2026-12-07:day",
    barsKey: "speed:",
  });
  expect(configMounts).toBe(2);
  expect(configUnmounts).toBe(1);

  // Losing activity or unmounting the chart unmounts LayoutAnimationConfig with skipExiting enabled.
  screen.render({ hasActivity: false });
  expect(configUnmounts).toBe(2);
});
