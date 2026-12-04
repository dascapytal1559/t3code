import {
  MOBILE_ERROR_MESSAGE_MAX_LENGTH,
  MOBILE_ERROR_STACK_MAX_LENGTH,
  MobileErrorReport,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { buildMobileErrorReport, type MobileErrorContext } from "./mobile-error-report";

const context: MobileErrorContext = {
  appVersion: "1.0.0",
  build: "142",
  platform: "ios",
  osVersion: "26.1",
  screen: "Thread",
};
const occurredAt = new Date("2026-12-04T09:30:00.000Z");
const build = (error: unknown, overrides: Partial<MobileErrorContext> = {}) =>
  buildMobileErrorReport({
    id: "report-1",
    error,
    kind: "error",
    fatal: true,
    occurredAt,
    context: { ...context, ...overrides },
  });
const isReport = Schema.is(MobileErrorReport);

describe("buildMobileErrorReport", () => {
  it("keeps an error's type, message, stack, time and screen", () => {
    const error = new TypeError("undefined is not a function");
    const report = build(error);
    expect(report).toMatchObject({
      message: "TypeError: undefined is not a function",
      stack: error.stack,
      occurredAt: "2026-12-04T09:30:00.000Z",
      build: "142",
      screen: "Thread",
    });
    expect(isReport(report)).toBe(true);
  });

  it("describes thrown values that are not errors", () => {
    expect(build("plain text").message).toBe("plain text");
    expect(build({ code: 7 }).message).toBe('{"code":7}');
    expect(build(undefined).message).toBe("undefined");
    expect(build("plain text").stack).toBeNull();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(build(circular).message).toBe("[object Object]");
  });

  it("clips everything to what the server accepts", () => {
    const error = new Error("m".repeat(MOBILE_ERROR_MESSAGE_MAX_LENGTH + 10));
    error.stack = "s".repeat(MOBILE_ERROR_STACK_MAX_LENGTH + 10);
    const report = build(error, { screen: "r".repeat(500) });
    expect(report.message).toHaveLength(MOBILE_ERROR_MESSAGE_MAX_LENGTH);
    expect(report.stack).toHaveLength(MOBILE_ERROR_STACK_MAX_LENGTH);
    expect(isReport(report)).toBe(true);
  });
});
