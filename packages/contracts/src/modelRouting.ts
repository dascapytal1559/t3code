import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

const text = (maxLength: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(maxLength));

/** A calendar day, `YYYY-MM-DD`. */
const CalendarDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter(
    (day) =>
      Option.exists(DateTime.make(day), (at) => DateTime.formatIso(at) === `${day}T00:00:00.000Z`),
    { description: "a day as YYYY-MM-DD" },
  ),
);

/** How hard a routed model is asked to think; absent leaves it at the model's own default. */
export const RoutingEffort = Schema.Literals(["low", "medium", "high", "xhigh", "max", "ultra"]);
export type RoutingEffort = typeof RoutingEffort.Type;

export const RoutingTarget = Schema.Struct({
  /** The model's id, such as `claude-opus-5-5`. */
  model: text(120),
  /** The agent app it runs in, such as `Claude Code`. */
  app: text(40),
  effort: Schema.optionalKey(RoutingEffort),
});
export type RoutingTarget = typeof RoutingTarget.Type;

/** One rule of FirstMate's routing table, in the user's words: a kind of work and who gets it. */
export const RoutingRule = Schema.Struct({
  work: text(80),
  /** More than one means either may take it; `note` says how it is chosen. */
  models: Schema.Array(RoutingTarget).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  note: Schema.optionalKey(text(120)),
  /** The user must say yes before this work starts. */
  needsYes: Schema.optionalKey(Schema.Boolean),
  when: Schema.optionalKey(text(300)),
  why: Schema.optionalKey(
    Schema.Struct({
      text: text(500),
      /** `text` is what the user said, not a summary of it. */
      quoted: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  /** The day the rule was made. */
  since: Schema.optionalKey(CalendarDay),
});
export type RoutingRule = typeof RoutingRule.Type;

/**
 * FirstMate's model routing table, which it pushes over MCP (`t3_routing_set`) and the Model
 * routing page shows read-only. FirstMate is the only writer.
 */
export const RoutingRules = Schema.Array(RoutingRule).check(
  Schema.isMaxLength(40),
  Schema.makeFilter((rules) =>
    new Set(rules.map(({ work }) => work)).size === rules.length
      ? true
      : "Two rules name the same work.",
  ),
);
export type RoutingRules = typeof RoutingRules.Type;
