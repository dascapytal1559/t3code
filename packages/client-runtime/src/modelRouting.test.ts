import type { RoutingRule, RoutingTarget } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { routedModelCentres, routingBoard } from "./modelRouting.ts";

const opus: RoutingTarget = { model: "claude-opus-5-5", app: "Claude Code" };
const neon: RoutingTarget = { model: "gemini-4-neon", app: "Antigravity" };
const fable: RoutingTarget = { model: "claude-fable-5-2", app: "Claude Code", effort: "xhigh" };
const sol: RoutingTarget = { model: "gpt-6.2-sol", app: "Codex", effort: "high" };
const grok: RoutingTarget = { model: "grok-4.7", app: "Grok", effort: "high" };

const rule = (work: string, ...models: RoutingTarget[]): RoutingRule => ({ work, models });

it("joins every kind of work to its own models, with no two lines crossing", () => {
  const rules = [
    rule("Everyday", opus, neon),
    rule("Large", fable),
    rule("Design", opus),
    rule("Investigation", sol),
    rule("Faster", neon),
    rule("Video", grok),
    rule("Pictures", grok, sol),
  ];
  const board = routingBoard(rules);

  expect(
    Object.fromEntries(
      board.rows.map(({ rule: { work }, models }) => [
        work,
        models.map((model) => `${board.models[model]!.name} ${board.models[model]!.version}`),
      ]),
    ),
  ).toEqual({
    Design: ["Opus 5.5"],
    Everyday: ["Opus 5.5", "Neon (Gemini 4)"],
    Faster: ["Neon (Gemini 4)"],
    Large: ["Fable 5.2"],
    Investigation: ["Sol (GPT-6.2)"],
    Pictures: ["Sol (GPT-6.2)", "Grok 4.7"],
    Video: ["Grok 4.7"],
  });

  const lines = board.rows.flatMap(({ models }, row) => models.map((model) => ({ row, model })));
  expect(lines.filter((a) => lines.some((b) => a.row < b.row && a.model > b.model))).toEqual([]);

  const centres = routedModelCentres(
    board,
    board.rows.map((_, row) => 10 + row * 20),
    44,
  );
  for (const [index, centre] of centres.entries()) {
    expect(centre - (centres[index - 1] ?? -22)).toBeGreaterThanOrEqual(44);
  }
});
