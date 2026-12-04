import { describe, expect, it } from "vite-plus/test";

import {
  WORKERS_MINI_MAP_DOT_CLASS_NAMES,
  WORKERS_MINI_MAP_LINE_DOTS,
  workersMiniMapForm,
} from "./workers-mini-map";

describe("workers mini-map", () => {
  it("colours working blue, the captain's orange and waiting gray", () => {
    expect(WORKERS_MINI_MAP_DOT_CLASS_NAMES).toEqual({
      working: "bg-adaptive-sky-600-400",
      forYou: "bg-adaptive-orange-600-400",
      waiting: "bg-foreground-muted",
    });
  });

  it("draws a dot per worker on one line while they fit, working first", () => {
    expect(workersMiniMapForm(["waiting", "forYou", "working", "waiting", "working"])).toEqual({
      kind: "dots",
      lines: [["working", "working", "forYou", "waiting", "waiting"]],
    });
    const full = Array.from({ length: WORKERS_MINI_MAP_LINE_DOTS }, () => "waiting" as const);
    expect(workersMiniMapForm(full)).toEqual({ kind: "dots", lines: [full] });
  });

  it("puts working on the first line and the rest on the second once one line overflows", () => {
    expect(
      workersMiniMapForm([
        "waiting",
        "working",
        "forYou",
        "waiting",
        "working",
        "waiting",
        "forYou",
        "working",
        "waiting",
      ]),
    ).toEqual({
      kind: "dots",
      lines: [
        ["working", "working", "working"],
        ["forYou", "forYou", "waiting", "waiting", "waiting", "waiting"],
      ],
    });
    const working = Array.from({ length: WORKERS_MINI_MAP_LINE_DOTS }, () => "working" as const);
    const rest = Array.from({ length: WORKERS_MINI_MAP_LINE_DOTS }, () => "waiting" as const);
    expect(workersMiniMapForm([...rest, ...working])).toEqual({
      kind: "dots",
      lines: [working, rest],
    });
  });

  it("counts each colour once working overflows its line, leaving out empty ones", () => {
    const states = [
      ...Array.from({ length: WORKERS_MINI_MAP_LINE_DOTS + 1 }, () => "working" as const),
      "waiting" as const,
    ];
    expect(workersMiniMapForm(states)).toEqual({
      kind: "counts",
      counts: [
        { state: "working", count: WORKERS_MINI_MAP_LINE_DOTS + 1 },
        { state: "waiting", count: 1 },
      ],
    });
  });

  it("counts each colour once the second line overflows", () => {
    const states = [
      "working" as const,
      ...Array.from({ length: WORKERS_MINI_MAP_LINE_DOTS }, () => "waiting" as const),
      "forYou" as const,
    ];
    expect(workersMiniMapForm(states)).toEqual({
      kind: "counts",
      counts: [
        { state: "working", count: 1 },
        { state: "forYou", count: 1 },
        { state: "waiting", count: WORKERS_MINI_MAP_LINE_DOTS },
      ],
    });
  });

  it("has no dots when no worker is doing anything", () => {
    expect(workersMiniMapForm([])).toEqual({ kind: "dots", lines: [] });
  });
});
