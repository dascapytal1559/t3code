import "~/index.css";

import { formatDayShort } from "@t3tools/shared/usageFormat";
import type { UsageDay } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  UsageProviderChart,
  UsageStackedChart,
  type ChartSeries,
  type ChartTransition,
} from "./UsageProviderChart";

const DAYS = ["2026-11-01", "2026-11-02", "2026-11-03"];
const STACKED: readonly ChartSeries[] = [
  { key: "a", label: "A", color: "red" },
  { key: "b", label: "B", color: "blue" },
];
const MIRROR: readonly ChartSeries[] = [
  { key: "a", label: "A", color: "red" },
  { key: "b", label: "B", color: "blue", below: true },
];
const valueAt = () => 10;

function chart(series: readonly ChartSeries[], transition: ChartTransition | null) {
  return (
    <UsageStackedChart
      series={series}
      valueAt={valueAt}
      caption="Usage"
      days={DAYS}
      hours={[]}
      metric="tokens"
      referenceTime={undefined}
      resolution="day"
      timeZone="UTC"
      hour12={false}
      annotations={[{ annotation: { date: "2026-11-02" as UsageDay, label: "Note" }, index: 1 }]}
      transition={transition}
    />
  );
}

describe("UsageStackedChart annotations", () => {
  it("moves an annotation's dot and line with the zero line as the chart turns mirror", async () => {
    await using screen = await render(chart(STACKED, null));
    const plot = screen.container.querySelector<HTMLElement>(
      '[data-chart-layer="current"]',
    )!.parentElement!;
    const dot = screen.container.querySelector<HTMLElement>(".rounded-full.size-1\\.5")!;
    const line = dot.previousElementSibling as HTMLElement;
    const centre = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return rect.top + rect.height / 2;
    };
    const foot = plot.getBoundingClientRect().bottom;
    expect(centre(dot)).toBeCloseTo(foot, 0);

    await screen.rerender(chart(MIRROR, { id: 1, kind: "switch", series: STACKED, valueAt }));
    const moves = [...dot.getAnimations(), ...line.getAnimations()];
    expect(moves).toHaveLength(2);
    for (const move of moves) {
      move.pause();
      move.currentTime = 0;
    }
    // As the bars start to morph, the anchor still stands on the old zero line, the foot.
    expect(centre(dot)).toBeCloseTo(foot, 0);
    expect(line.getBoundingClientRect().top).toBeCloseTo(foot, 0);

    for (const move of moves) move.finish();
    // A mirror chart's centre line, 134 of its 260 units down.
    const middle =
      plot.getBoundingClientRect().top + plot.getBoundingClientRect().height * (134 / 260);
    expect(centre(dot)).toBeCloseTo(middle, 0);
    expect(line.getBoundingClientRect().top).toBeCloseTo(middle, 0);
  });
});

const daily = Array.from({ length: 90 }, (_, index) => ({
  day: new Date(Date.UTC(2026, 7, index + 1)).toISOString().slice(0, 10),
  costUsd: index + 1,
  totalTokens: 0,
  byProvider: new Map([["codex" as const, { costUsd: index + 1, totalTokens: 0 }]]),
}));

function providerChart(length: number) {
  const visible = daily.slice(-length);
  return (
    <div style={{ width: 960 }}>
      <UsageProviderChart
        providers={["codex"]}
        days={visible.map(({ day }) => day)}
        daily={visible}
        hours={[]}
        hourly={[]}
        metric="cost"
        referenceTime={undefined}
        resolution="day"
        timeZone="UTC"
        hour12={false}
      />
    </div>
  );
}

it.each([
  { from: 90, to: 7, before: 67, after: 5 },
  { from: 7, to: 90, before: 5, after: 67 },
])(
  "keeps a stationary hover on the bucket under the pointer from $from to $to days",
  async ({ from, to, before, after }) => {
    await using screen = await render(providerChart(from));
    const plot = screen.container
      .querySelector('[data-chart-layer="current"]')!
      .closest<HTMLElement>(".relative.h-full")!;
    const tooltipLabel = () => plot.querySelector(".surface-glass > div")?.textContent;
    const labelAt = (length: number, index: number) =>
      formatDayShort(daily.slice(-length)[index]!.day);

    await page.elementLocator(plot).hover({
      position: { x: Math.ceil(plot.getBoundingClientRect().width * 0.75), y: 100 },
    });
    expect(tooltipLabel()).toBe(labelAt(from, before));

    await screen.rerender(providerChart(to));

    expect(tooltipLabel()).toBe(labelAt(to, after));
  },
);
