import { describe, expect, it } from "@effect/vitest";

import type { RawSnapshotData, RawSnapshotNode } from "./diff.ts";
import { layoutFindings } from "./layout.ts";

const VIEWPORT = { width: 402, height: 874 };

type NodeInput = Omit<RawSnapshotNode, "index" | "rect"> & {
  readonly rect: readonly [number, number, number, number];
};

/** A tree from nodes listed in order; `parentIndex` defaults to the screen root. */
function snapshot(...nodes: ReadonlyArray<NodeInput>): RawSnapshotData {
  return {
    viewport: VIEWPORT,
    nodes: [
      { index: 0, type: "Application", kind: "application", rect: { x: 0, y: 0, ...VIEWPORT } },
      ...nodes.map((node, offset) => {
        const [x, y, width, height] = node.rect;
        return { parentIndex: 0, ...node, index: offset + 1, rect: { x, y, width, height } };
      }),
    ],
  };
}

const button = (label: string, rect: NodeInput["rect"], extra: Partial<NodeInput> = {}) =>
  ({ type: "Button", kind: "button", label, hittable: true, rect, ...extra }) satisfies NodeInput;

describe("layout findings", () => {
  it("flags two buttons drawn over each other, as the model button under Send was", () => {
    const found = layoutFindings(
      snapshot(
        button("Model and reasoning settings", [318, 728, 30, 44]),
        button("Send", [340, 728, 44, 44]),
      ),
    );
    expect(found).toMatchObject([
      {
        kind: "overlap",
        label: "Model and reasoning settings × Send",
        rect: { x: 340, y: 728, width: 8, height: 44 },
      },
    ]);
  });

  it("flags a button drawn under Send while Send is disabled, as in an empty reply box", () => {
    const found = layoutFindings(
      snapshot(
        button("Model and reasoning settings", [326, 728, 30, 44]),
        button("Send", [340, 728, 44, 44], { hittable: false, enabled: false }),
      ),
    );
    expect(found.map((finding) => finding.label)).toEqual(["Model and reasoning settings × Send"]);
  });

  it("leaves a disabled control wholly behind another, as the hidden scroll-to-end arrow is", () => {
    const found = layoutFindings(
      snapshot(
        button("Open queue, 1 message", [151, 676, 100, 38]),
        button("Scroll to end", [212, 676, 39, 38], { hittable: false, enabled: false }),
      ),
    );
    expect(found).toEqual([]);
  });

  it("leaves neighbours that only touch, and content scrolled under fixed chrome", () => {
    const found = layoutFindings(
      snapshot(
        button("Add attachment", [266, 728, 44, 44]),
        button("Model and reasoning settings", [310, 728, 30, 44]),
        button("Send", [340, 728, 44, 44]),
        { type: "ScrollView", kind: "scroll-area", rect: [0, 0, 402, 874] },
        button("Worked for 5s", [20, 50, 363, 38], { parentIndex: 4 }),
        button("More actions", [346, 66, 36, 36]),
      ),
    );
    expect(found).toEqual([]);
  });

  it("ignores a screen covered by another, whose controls are not hittable", () => {
    const found = layoutFindings(
      snapshot(
        button("Back", [16, 60, 44, 44]),
        button("Close", [16, 60, 44, 44], { hittable: false }),
      ),
    );
    expect(found).toEqual([]);
  });

  it("checks only what a modal's backdrop leaves on top, as the workers drop-down draws", () => {
    const found = layoutFindings(
      snapshot(
        { type: "Window", kind: "window", rect: [0, 0, 402, 874] },
        { type: "Other", parentIndex: 1, rect: [0, 0, 402, 874] },
        button("More actions", [346, 66, 36, 36], { parentIndex: 2 }),
        button("Send", [340, 728, 44, 44], { parentIndex: 2 }),
        { type: "Other", parentIndex: 1, rect: [0, 0, 402, 874] },
        button("Close workers", [355, 72, 31, 31], { parentIndex: 5 }),
        button("Close workers", [0, 0, 402, 874], { parentIndex: 5 }),
        button("Worker row", [0, 700, 402, 90], { parentIndex: 5 }),
        button("Worker menu", [360, 740, 30, 30], { parentIndex: 5 }),
      ),
    );
    expect(found.map((finding) => finding.label)).toEqual(["Worker row × Worker menu"]);
  });

  it("leaves a list row drawn over its own swipe actions", () => {
    const found = layoutFindings(
      snapshot(
        { type: "Other", rect: [25, 415, 352, 47] },
        { type: "Other", parentIndex: 1, rect: [25, 415, 352, 47] },
        button("Remove queued message", [304, 415, 73, 47], { parentIndex: 2 }),
        { type: "Other", parentIndex: 1, rect: [25, 415, 352, 47] },
        button("Send now, queued message 1", [257, 415, 120, 47], { parentIndex: 4 }),
      ),
    );
    expect(found).toEqual([]);
  });

  it("leaves UIKit's own views, such as an edit menu's page button parked off screen", () => {
    const found = layoutFindings(
      snapshot(button("Previous Page", [-15, 576, 36, 36], { role: "_UIEditMenuPageButton" })),
    );
    expect(found).toEqual([]);
  });

  it("flags a sheet's content that sits below the sheet's edge, as the half-height context sheet did", () => {
    const found = layoutFindings(
      snapshot(
        { type: "Other", role: "UIDropShadowView", kind: "other", rect: [0, 480, 402, 394] },
        { type: "ScrollView", kind: "scroll-area", parentIndex: 1, rect: [0, 480, 402, 394] },
        button("Start a new session", [16, 900, 370, 50], { parentIndex: 2 }),
        {
          type: "StaticText",
          kind: "text",
          label: "Context",
          parentIndex: 2,
          rect: [16, 500, 100, 20],
        },
      ),
    );
    expect(found).toMatchObject([
      {
        kind: "cut-off",
        label: "Start a new session",
        detail: expect.stringContaining("needs a scroll"),
      },
    ]);
  });

  it("flags a status line its sheet cuts in half", () => {
    const found = layoutFindings(
      snapshot(
        { type: "Other", role: "UIDropShadowView", kind: "other", rect: [0, 400, 402, 474] },
        {
          type: "StaticText",
          kind: "text",
          label: "Testing · 12m",
          parentIndex: 1,
          rect: [16, 860, 200, 20],
        },
      ),
    );
    expect(found).toMatchObject([
      { kind: "cut-off", detail: expect.stringContaining("70% shown") },
    ]);
  });

  it("flags a fixed control the screen edge cuts off, not a list row scrolled past it", () => {
    const found = layoutFindings(
      snapshot(
        button("Send", [380, 728, 44, 44]),
        { type: "ScrollView", kind: "scroll-area", rect: [0, 0, 402, 874] },
        button("Older message", [16, 850, 370, 60], { parentIndex: 2 }),
      ),
    );
    expect(found).toMatchObject([{ kind: "cut-off", label: "Send" }]);
  });

  it("flags text clipped by a scroll area that does not scroll", () => {
    const found = layoutFindings(
      snapshot(
        { type: "ScrollView", kind: "scroll-area", rect: [0, 100, 402, 100] },
        {
          type: "Other",
          kind: "other",
          label: "Vertical scroll bar, 1 page",
          parentIndex: 1,
          rect: [390, 100, 10, 100],
        },
        {
          type: "StaticText",
          kind: "text",
          label: "Resets in 2 days",
          parentIndex: 1,
          rect: [16, 180, 200, 40],
        },
      ),
    );
    expect(found).toMatchObject([{ kind: "cut-off", label: "Resets in 2 days" }]);
  });

  it("flags a placeholder left in text once, on the innermost element", () => {
    const found = layoutFindings(
      snapshot(
        {
          type: "Other",
          kind: "other",
          label: "Bosun, started {time} ago",
          rect: [16, 100, 370, 60],
        },
        {
          type: "StaticText",
          kind: "text",
          label: "started {time} ago",
          parentIndex: 1,
          rect: [16, 130, 200, 20],
        },
        {
          type: "StaticText",
          kind: "text",
          label: "{count, plural, one {# worker} other {# workers}}",
          rect: [16, 200, 200, 20],
        },
        {
          type: "StaticText",
          kind: "text",
          label: 'JSON: {"a": 1} and {}',
          rect: [16, 240, 200, 20],
        },
      ),
    );
    expect(found.map((finding) => [finding.kind, finding.label])).toEqual([
      ["placeholder", "started {time} ago"],
      ["placeholder", "{count, plural, one {# worker} other {# workers}}"],
    ]);
  });
});
