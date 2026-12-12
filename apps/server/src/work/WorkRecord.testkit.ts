import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as WorkRecord from "./WorkRecord.ts";

/**
 * The record as the server hosts it, opened in the caller's scope on the test's state directory.
 * Every test builds it here, so a change to how T3 reaches the record is made once.
 */
export const hostRecord = Layer.build(WorkRecord.layer).pipe(
  Effect.map((context) => Context.get(context, WorkRecord.WorkRecord)),
);
