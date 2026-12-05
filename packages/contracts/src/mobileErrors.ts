import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Fork: the phone keeps its JavaScript errors and sends them to its server on the next launch. */
export const MOBILE_ERROR_STACK_MAX_LENGTH = 16_000;
export const MOBILE_ERROR_REPORTS_MAX_PER_CALL = 50;

const Label = Schema.String.check(Schema.isMaxLength(128));

export const MobileErrorKind = Schema.Literals(["error", "unhandled-rejection"]);
export type MobileErrorKind = typeof MobileErrorKind.Type;

export const MobileErrorReport = Schema.Struct({
  /** Stable across resends, so a report the server saw twice reads as one. */
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  kind: MobileErrorKind,
  /** React Native aborts the app after a fatal error. */
  fatal: Schema.Boolean,
  /** The error's type, such as TypeError. Never its message, which can hold what the user wrote. */
  name: Schema.NullOr(Label),
  /** Call frames only, each file named without its folders. */
  stack: Schema.NullOr(Schema.String.check(Schema.isMaxLength(MOBILE_ERROR_STACK_MAX_LENGTH))),
  occurredAt: IsoDateTime,
  appVersion: Schema.NullOr(Label),
  build: Schema.NullOr(Label),
  platform: Label,
  osVersion: Schema.NullOr(Label),
  /** The navigation route on screen when the error happened. */
  screen: Schema.NullOr(Label),
});
export type MobileErrorReport = typeof MobileErrorReport.Type;

export const MobileErrorReportInput = Schema.Struct({
  reports: Schema.Array(MobileErrorReport).check(
    Schema.isMaxLength(MOBILE_ERROR_REPORTS_MAX_PER_CALL),
  ),
});
export type MobileErrorReportInput = typeof MobileErrorReportInput.Type;

export class MobileErrorReportError extends Schema.TaggedError<MobileErrorReportError>()(
  "MobileErrorReportError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The server could not save the phone's error reports.";
  }
}
