import { describe, expect, it } from "vite-plus/test";

import type { ThreadListV2CrewState } from "./threadListV2";
import { WORKERS_MINI_MAP_DOT_CLASS_NAMES, workersMiniMapForm } from "./workers-mini-map";

const dots = (working: number, waiting: number, forYou: number): ThreadListV2CrewState[] => [
  ...Array.from({ length: working }, () => "working" as const),
  ...Array.from({ length: waiting }, () => "waiting" as const),
  ...Array.from({ length: forYou }, () => "forYou" as const),
];

describe("workers mini-map", () => {
  it("colours working blue, waiting gray and the captain's orange", () => {
    expect(WORKERS_MINI_MAP_DOT_CLASS_NAMES).toEqual({
      working: "bg-adaptive-sky-600-400",
      forYou: "bg-adaptive-orange-600-400",
      waiting: "bg-foreground-muted",
    });
  });

  it("draws up to eight dots on one line, working, then waiting, then the captain's", () => {
    expect(workersMiniMapForm(["waiting", "forYou", "working", "waiting", "working"])).toEqual({
      kind: "dots",
      lines: [["working", "working", "waiting", "waiting", "forYou"]],
    });
    expect(workersMiniMapForm(dots(1, 0, 1))).toEqual({ kind: "dots", lines: [dots(1, 0, 1)] });
    expect(workersMiniMapForm(dots(3, 3, 2))).toEqual({ kind: "dots", lines: [dots(3, 3, 2)] });
  });

  it("breaks past eight with the captain's orange alone on the second line", () => {
    expect(workersMiniMapForm(dots(5, 3, 4))).toEqual({
      kind: "dots",
      lines: [dots(5, 3, 0), dots(0, 0, 4)],
    });
    expect(workersMiniMapForm(dots(4, 4, 4))).toEqual({
      kind: "dots",
      lines: [dots(4, 4, 0), dots(0, 0, 4)],
    });
    expect(workersMiniMapForm(dots(1, 2, 9))).toEqual({
      kind: "dots",
      lines: [dots(1, 2, 0), dots(0, 0, 9)],
    });
    expect(workersMiniMapForm(dots(2, 0, 7))).toEqual({
      kind: "dots",
      lines: [dots(2, 0, 0), dots(0, 0, 7)],
    });
  });

  it("breaks between blue and gray where the wider line is narrowest when no orange sets the break", () => {
    expect(workersMiniMapForm(dots(5, 4, 0))).toEqual({
      kind: "dots",
      lines: [dots(5, 0, 0), dots(0, 4, 0)],
    });
    expect(workersMiniMapForm(dots(0, 0, 9))).toEqual({
      kind: "dots",
      lines: [dots(0, 0, 4), dots(0, 0, 5)],
    });
  });

  it("keeps a colour whole on a line of up to twelve rather than split it narrower", () => {
    expect(workersMiniMapForm(dots(12, 0, 4))).toEqual({
      kind: "dots",
      lines: [dots(12, 0, 0), dots(0, 0, 4)],
    });
    expect(workersMiniMapForm(dots(0, 12, 4))).toEqual({
      kind: "dots",
      lines: [dots(0, 12, 0), dots(0, 0, 4)],
    });
  });

  it("splits a colour of more than twelve across the two lines", () => {
    expect(workersMiniMapForm(dots(15, 0, 0))).toEqual({
      kind: "dots",
      lines: [dots(7, 0, 0), dots(8, 0, 0)],
    });
    expect(workersMiniMapForm(dots(13, 2, 1))).toEqual({
      kind: "dots",
      lines: [dots(8, 0, 0), dots(5, 2, 1)],
    });
  });

  it("splits a colour when no break between colours keeps both lines to twelve", () => {
    expect(workersMiniMapForm(dots(1, 12, 1))).toEqual({
      kind: "dots",
      lines: [dots(1, 6, 0), dots(0, 6, 1)],
    });
  });

  it("counts each colour past sixteen, leaving out empty ones", () => {
    expect(workersMiniMapForm(dots(16, 0, 0)).kind).toBe("dots");
    expect(workersMiniMapForm(dots(9, 0, 8))).toEqual({
      kind: "counts",
      counts: [
        { state: "working", count: 9 },
        { state: "forYou", count: 8 },
      ],
    });
    expect(workersMiniMapForm(dots(7, 6, 5))).toEqual({
      kind: "counts",
      counts: [
        { state: "working", count: 7 },
        { state: "waiting", count: 6 },
        { state: "forYou", count: 5 },
      ],
    });
  });

  it("has no dots when no worker is doing anything", () => {
    expect(workersMiniMapForm([])).toEqual({ kind: "dots", lines: [] });
  });
});
