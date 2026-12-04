import type { BoxBand, BoxModel } from "@t3tools/client-runtime/usage-breakdowns";
import { describe, expect, it } from "vite-plus/test";

import { breakdownRows } from "./usageBreakdownRows";

const band = (key: string, costUsd: number, totalTokens = costUsd * 1000): BoxBand => ({
  key,
  label: key,
  named: true,
  color: `colour-${key}`,
  costUsd,
  totalTokens,
});

const model: BoxModel = {
  kind: "device",
  groups: [
    { ...band("computer", 60), children: [band("computerDirect", 45), band("computerSent", 15)] },
    {
      ...band("phone", 40),
      children: [band("phoneDirect", 30)],
      remainder: { costUsd: 10, totalTokens: 10_000 },
    },
    { ...band("unlabelled", 0.06), children: [] },
  ],
  valueAt: () => 0,
};

describe("breakdownRows", () => {
  it("lists every group, and an opened parent's children under it", () => {
    const rows = breakdownRows(model, new Set(["computer"]), "cost", 100);

    expect(rows.map((row) => [row.band.key, row.kind])).toEqual([
      ["computer", "group"],
      ["computerDirect", "child"],
      ["computerSent", "child"],
      ["phone", "group"],
      ["unlabelled", "group"],
    ]);
    expect(rows[0]).toMatchObject({ opens: true, expanded: true, share: 0.6 });
    expect(rows[1]).toMatchObject({ childIndex: 0, lastChild: false });
    expect(rows[2]).toMatchObject({ childIndex: 1, lastChild: true });
    expect(rows[3]).toMatchObject({ opens: true, expanded: false });
    expect(rows[4]).toMatchObject({ opens: false, expanded: false });
  });

  it("ranks every figure on one scale, whether or not its parent is open", () => {
    const closed = breakdownRows(model, new Set(), "cost", 100);
    const open = breakdownRows(model, new Set(["computer", "phone"]), "cost", 100);
    const emphasisOf = (rows: typeof closed, key: string) =>
      rows.find((row) => row.band.key === key)?.emphasis;

    expect(emphasisOf(closed, "computer")).toBe(1);
    expect(emphasisOf(open, "computer")).toBe(1);
    expect(emphasisOf(open, "phone")).toBe(emphasisOf(closed, "phone"));
    // Cents sit at the bottom of a scale whose top is tens of dollars.
    expect(emphasisOf(closed, "unlabelled")).toBe(0);
  });

  it("reads the share as nothing when the window has no total", () => {
    expect(breakdownRows(model, new Set(), "cost", 0)[0]!.share).toBe(0);
  });
});
