import { describe, expect, it } from "vite-plus/test";

import {
  WORKERS_MINI_MAP_DOT_CLASS_NAMES,
  WORKERS_MINI_MAP_MAX_DOTS,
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

  it("draws a dot per worker, working first", () => {
    expect(workersMiniMapForm(["waiting", "forYou", "working", "waiting", "working"])).toEqual({
      kind: "dots",
      dots: ["working", "working", "forYou", "waiting", "waiting"],
    });
  });

  it("counts each colour once the dots no longer fit, leaving out empty ones", () => {
    const states = [
      ...Array.from({ length: WORKERS_MINI_MAP_MAX_DOTS - 2 }, () => "waiting" as const),
      "working" as const,
      "working" as const,
      "working" as const,
    ];
    expect(workersMiniMapForm(states)).toEqual({
      kind: "counts",
      counts: [
        { state: "working", count: 3 },
        { state: "waiting", count: WORKERS_MINI_MAP_MAX_DOTS - 2 },
      ],
    });
  });

  it("has no dots when no worker is doing anything", () => {
    expect(workersMiniMapForm([])).toEqual({ kind: "dots", dots: [] });
  });
});
