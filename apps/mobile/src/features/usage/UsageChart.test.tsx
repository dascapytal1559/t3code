import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type NativeProps = {
  readonly children?: ReactNode;
  readonly exiting?: unknown;
  readonly fill?: string;
  readonly onLayout?: (event: {
    nativeEvent: { layout: { width: number; height: number } };
  }) => void;
};

/** Where bars that are still playing their exit animation stay on screen. */
const { exitingLayer } = vi.hoisted(() => ({
  exitingLayer: { current: null as HTMLElement | null },
}));

vi.mock("react-native", async () => {
  const { useLayoutEffect } = await import("react");
  function View({ children, onLayout }: NativeProps) {
    useLayoutEffect(() => {
      onLayout?.({ nativeEvent: { layout: { width: 300, height: 160 } } });
    }, []);
    return <div>{children}</div>;
  }
  return {
    PixelRatio: { get: () => 2 },
    Pressable: ({ children }: NativeProps) => <button type="button">{children}</button>,
    View,
  };
});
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
// Reanimated's documented contract: a view with an `exiting` animation stays on screen after it
// is removed, even when an ancestor is, unless a `LayoutAnimationConfig` with `skipExiting`
// around it is itself being removed.
vi.mock("react-native-reanimated", async () => {
  const { createContext, useContext, useLayoutEffect, useRef } = await import("react");
  const SkippingExits = createContext<{ current: boolean } | null>(null);
  function LayoutAnimationConfig({
    skipExiting,
    children,
  }: {
    readonly skipExiting?: boolean;
    readonly children: ReactNode;
  }) {
    const removing = useRef(false);
    useLayoutEffect(
      () => () => {
        removing.current = skipExiting === true;
      },
      [skipExiting],
    );
    return <SkippingExits.Provider value={removing}>{children}</SkippingExits.Provider>;
  }
  function AnimatedView({ children, exiting }: NativeProps) {
    const node = useRef<HTMLDivElement>(null);
    const skipping = useContext(SkippingExits);
    useLayoutEffect(() => {
      const shown = node.current;
      return () => {
        if (exiting !== undefined && skipping?.current !== true && shown) {
          exitingLayer.current?.append(shown.cloneNode(true));
        }
      };
    }, []);
    return <div ref={node}>{children}</div>;
  }
  return { default: { View: AnimatedView }, LayoutAnimationConfig };
});
vi.mock("react-native-svg", () => ({
  Svg: ({ children }: NativeProps) => <svg>{children}</svg>,
  Path: ({ fill }: NativeProps) => <path data-fill={fill} />,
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

const TOKENS = "#d97757";
const COST = "#10a37f";
const COST_BY_SPEED = "#6366f1";

const baseProps = {
  title: "Daily processed tokens over 30 days",
  caption: "Daily processed tokens by provider",
  scope: "tokens:2026-11-08:2026-12-07:day",
  periods: ["2026-12-06", "2026-12-07"],
  series: [{ key: "claude", label: "Claude Code", color: TOKENS }],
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

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const exiting = document.createElement("div");
  exitingLayer.current = exiting;
  const root = createRoot(container);
  const render = (overrides: Partial<Parameters<typeof UsageChart>[0]> = {}) =>
    act(() => root.render(<UsageChart {...baseProps} {...overrides} />));
  render();
  return {
    render,
    /** The bar colors on screen: the chart's own, then those still exiting; the exits then end. */
    barsOnScreen: () => {
      const fills = [...container.querySelectorAll("path"), ...exiting.querySelectorAll("path")]
        .map((path) => path.getAttribute("data-fill"))
        .filter((fill) => fill !== null);
      exiting.replaceChildren();
      return fills;
    },
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      exitingLayer.current = null;
      vi.unstubAllGlobals();
    },
  };
}

it("leaves no old bars on screen after a tab switch, while breakdown switches still animate", () => {
  using screen = mount();
  expect(screen.barsOnScreen()).toEqual([TOKENS]);

  screen.render({
    metric: "cost",
    scope: "cost:2026-11-08:2026-12-07:day",
    series: [{ key: "claude", label: "Claude Code", color: COST }],
    barsKey: "provider:cost",
  });
  expect(screen.barsOnScreen()).toEqual([COST]);

  // A breakdown switch within the same tab plays the old bars out.
  screen.render({
    metric: "cost",
    scope: "cost:2026-11-08:2026-12-07:day",
    series: [{ key: "fast", label: "Fast", color: COST_BY_SPEED }],
    barsKey: "speed:",
  });
  expect(screen.barsOnScreen()).toEqual([COST_BY_SPEED, COST]);

  screen.render({
    metric: "cost",
    scope: "cost:2026-11-08:2026-12-07:day",
    series: [{ key: "fast", label: "Fast", color: COST_BY_SPEED }],
    barsKey: "speed:",
    hasActivity: false,
  });
  expect(screen.barsOnScreen()).toEqual([]);
});
