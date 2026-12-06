import { describe, expect, it } from "vite-plus/test";

import type { ThreadListV2CrewState } from "./threadListV2";
import { WORKERS_MINI_MAP_DOT_CLASS_NAMES, workersMiniMapForm } from "./workers-mini-map";

const dots = (working: number, forYou: number, waiting: number): ThreadListV2CrewState[] => [
  ...Array.from({ length: working }, () => "working" as const),
  ...Array.from({ length: forYou }, () => "forYou" as const),
  ...Array.from({ length: waiting }, () => "waiting" as const),
];

describe("workers mini-map", () => {
  it("colours working blue, the captain's orange and waiting gray", () => {
    expect(WORKERS_MINI_MAP_DOT_CLASS_NAMES).toEqual({
      working: "bg-adaptive-sky-600-400",
      forYou: "bg-adaptive-orange-600-400",
      waiting: "bg-foreground-muted",
    });
  });

  it("draws up to eight dots on one line, working, then the captain's, then waiting", () => {
    expect(workersMiniMapForm(["waiting", "forYou", "working", "waiting", "working"])).toEqual({
      kind: "dots",
      lines: [["working", "working", "forYou", "waiting", "waiting"]],
    });
    expect(workersMiniMapForm(dots(1, 0, 1))).toEqual({ kind: "dots", lines: [dots(1, 0, 1)] });
    expect(workersMiniMapForm(dots(3, 3, 2))).toEqual({ kind: "dots", lines: [dots(3, 3, 2)] });
  });

  it("breaks past eight between colours where the wider line is narrowest", () => {
    expect(workersMiniMapForm(dots(5, 3, 4))).toEqual({
      kind: "dots",
      lines: [dots(5, 0, 0), dots(0, 3, 4)],
    });
    expect(workersMiniMapForm(dots(3, 2, 5))).toEqual({
      kind: "dots",
      lines: [dots(3, 2, 0), dots(0, 0, 5)],
    });
  });

  it("takes the earlier break when widths tie", () => {
    expect(workersMiniMapForm(dots(4, 4, 4))).toEqual({
      kind: "dots",
      lines: [dots(4, 0, 0), dots(0, 4, 4)],
    });
  });

  it("keeps a colour whole on a line of up to twelve rather than split it narrower", () => {
    expect(workersMiniMapForm(dots(12, 0, 4))).toEqual({
      kind: "dots",
      lines: [dots(12, 0, 0), dots(0, 0, 4)],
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
        { state: "waiting", count: 8 },
      ],
    });
  });

  it("has no dots when no worker is doing anything", () => {
    expect(workersMiniMapForm([])).toEqual({ kind: "dots", lines: [] });
  });
});
