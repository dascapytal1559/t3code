import {
  EnvironmentId,
  MOBILE_ERROR_STACK_MAX_LENGTH,
  MobileErrorReport,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({}));

import { MobileSecureStorageError } from "../../persistence/mobile-secure-storage";
import {
  buildMobileErrorReport,
  type MobileErrorContext,
  mobileErrorScreenOf,
} from "./mobile-error-report";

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

const frames = (count: number) =>
  Array.from({ length: count }, (_, index) => `    at frame${index} (main.jsbundle:1:${index})`);

describe("buildMobileErrorReport", () => {
  it("keeps an error's type, call frames, time, screen and message, without names or folders", () => {
    const error = new TypeError("Draft: meet Sam\nat noon in /Users/sam/plans.md");
    error.stack = [
      "TypeError: Draft: meet Sam",
      "at noon in /Users/sam/plans.md",
      "    at send (/private/var/containers/Bundle/Application/0A1B/T3.app/main.jsbundle:1:2345)",
      "    at anonymous (address at /private/var/containers/Bundle/Application/0A1B/T3.app/main.jsbundle:1:99)",
      "    at load (http://192.168.1.20:8081/index.bundle?platform=ios&dev=true:40:7)",
      "    at native (native)",
    ].join("\n");
    const report = build(error);
    expect(report).toEqual({
      id: "report-1",
      kind: "error",
      fatal: true,
      name: "TypeError",
      message: "Draft: meet … at noon in …/plans.md",
      cause: null,
      stack: [
        "    at send (main.jsbundle:1:2345)",
        "    at anonymous (address at main.jsbundle:1:99)",
        "    at load (index.bundle?platform=ios&dev=true:40:7)",
        "    at native (native)",
      ].join("\n"),
      occurredAt: "2026-12-04T09:30:00.000Z",
      appVersion: "1.0.0",
      build: "142",
      platform: "ios",
      osVersion: "26.1",
      screen: "Thread",
    });
    expect(JSON.stringify(report)).not.toMatch(/Sam|Users|sam\/|private|192\.168/);
    expect(isReport(report)).toBe(true);
  });

  it("names a refused Keychain read and its native cause", () => {
    const native = Object.assign(
      new Error(
        "Calling the 'getValueWithKeyAsync' function has failed\n→ Caused by: User interaction is not allowed.",
      ),
      { code: "ERR_KEY_CHAIN" },
    );
    const report = build(
      new MobileSecureStorageError({
        operation: "read",
        key: "t3code.agent-awareness.device-id",
        cause: native,
      }),
    );
    expect(report).toMatchObject({
      name: "MobileSecureStorageError",
      message:
        "Mobile secure storage operation read failed for key t3code.agent-awareness.device-id.",
      cause:
        "Error (ERR_KEY_CHAIN): Calling the 'getValueWithKeyAsync' function has failed → Caused by: User interaction is not allowed.",
    });
    expect(isReport(report)).toBe(true);
  });

  it("cuts what can name a person, a machine or a place out of messages", () => {
    const scrubbed = (message: string) => build(new Error(message)).message;
    expect(scrubbed('Could not open "Plans for Alex" from Sam\'s MacBook Pro')).toBe(
      'Could not open "…" from … MacBook …',
    );
    expect(scrubbed("Sent to sam@example.com and @example, call +61 491 570 156")).toBe(
      "Sent to … and @…, call …",
    );
    expect(
      scrubbed(
        "Fetch https://devbox.example.ts.net:3773/api/x?token=1 failed; wss://10.0.0.5:3773",
      ),
    ).toBe("Fetch …/ failed; …/");
    expect(scrubbed("Reading ~/notes/today.md on your-mac.local failed")).toBe(
      "Reading …/today.md on … failed",
    );
    expect(scrubbed("can't read 'title' of 'My secret plan', it isn't an object")).toBe(
      "can't read 'title' of '…', it isn't an object",
    );
    expect(scrubbed("   ")).toBeNull();
  });

  it("keeps no message line once the message has changed since the stack was built", () => {
    const error = new Error("Draft: meet Sam\nat noon in /Users/sam/plans.md");
    error.stack = [
      "Error: Draft: meet Sam",
      "at noon in /Users/sam/plans.md",
      "    at send (main.jsbundle:1:2345)",
    ].join("\n");
    error.message = "Request failed";
    const report = build(error);
    expect(report.stack).toBe("    at send (main.jsbundle:1:2345)");
    expect(JSON.stringify(report)).not.toMatch(/Draft|Sam|noon|plans/);
  });

  it("keeps nothing of thrown values that are not errors", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const value of ["draft text", { draft: "text" }, undefined, circular]) {
      expect(build(value)).toMatchObject({ name: null, stack: null });
      expect(JSON.stringify(build(value))).not.toMatch(/draft|text/);
    }
  });

  it("reports a stack with no call frames as none", () => {
    const error = new Error("only words");
    error.stack = "Error: only words";
    expect(build(error).stack).toBeNull();
  });

  it("clips everything to what the server accepts", () => {
    const error = new Error("m");
    error.name = "n".repeat(500);
    error.stack = [`${error.name}: m`, ...frames(MOBILE_ERROR_STACK_MAX_LENGTH / 10)].join("\n");
    const report = build(error, { screen: "r".repeat(500) });
    expect(report.stack).toHaveLength(MOBILE_ERROR_STACK_MAX_LENGTH);
    expect(isReport(report)).toBe(true);
  });
});

describe("mobileErrorScreenOf", () => {
  it("names the environment a route shows, and none for a route that shows no one environment", () => {
    expect(
      mobileErrorScreenOf({ name: "Thread", params: { environmentId: "own", threadId: "t" } }),
    ).toEqual({ name: "Thread", environmentId: EnvironmentId.make("own") });
    expect(mobileErrorScreenOf({ name: "Home" })).toEqual({ name: "Home", environmentId: null });
    expect(mobileErrorScreenOf({ name: "Thread", params: { environmentId: "" } })).toEqual({
      name: "Thread",
      environmentId: null,
    });
    expect(mobileErrorScreenOf(undefined)).toEqual({ name: null, environmentId: null });
  });
});
