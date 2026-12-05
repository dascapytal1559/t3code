import {
  EnvironmentId,
  MOBILE_ERROR_STACK_MAX_LENGTH,
  type MobileErrorKind,
  MobileErrorReport,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const LABEL_MAX_LENGTH = 128;

export interface MobileErrorContext {
  readonly appVersion: string | null;
  readonly build: string | null;
  readonly platform: string;
  readonly osVersion: string | null;
  readonly screen: string | null;
}

/** A report kept on the phone, with the environment whose screen raised it: the only one it may go to. */
export const SavedMobileError = Schema.Struct({
  environmentId: Schema.NullOr(EnvironmentId),
  report: MobileErrorReport,
});
export type SavedMobileError = typeof SavedMobileError.Type;

export interface MobileErrorScreen {
  readonly name: string | null;
  readonly environmentId: EnvironmentId | null;
}

const isEnvironmentId = Schema.is(EnvironmentId);

/** The route on screen, and the environment it shows when its path names one. */
export function mobileErrorScreenOf(
  route: { readonly name: string; readonly params?: object | undefined } | undefined,
): MobileErrorScreen {
  const environmentId: unknown = route?.params && Reflect.get(route.params, "environmentId");
  return {
    name: route?.name ?? null,
    environmentId: isEnvironmentId(environmentId) ? environmentId : null,
  };
}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);
const label = (text: string | null) => (text === null ? null : clip(text, LABEL_MAX_LENGTH));

// A call frame names where it ran in a closing `(file:line:col)` or `(native)`; message text that
// happens to start with "at " does not.
const FRAME = /^\s*at\s.*\((?:[^()]*:\d+:\d+|native)\)\s*$/;
// A URL's origin and a path's folders, so a frame names only its file.
const FOLDERS = /(?:[a-z][\w+.-]*:\/\/[^/\s()]*)?(?:\/[^/\s()]*)*\//gi;

/**
 * The call frames of a stack, which begins with the error's name and message: Hermes repeats the
 * message there, it can run over several lines, and it may have changed since the stack was built.
 */
function scrubStack(error: Error): string | null {
  if (typeof error.stack !== "string") return null;
  const headerLines = `${error.name}: ${String(error.message)}`.split("\n").length;
  const frames = error.stack
    .split("\n")
    .slice(headerLines)
    .filter((line) => FRAME.test(line))
    .map((line) => line.replace(FOLDERS, ""));
  return frames.length === 0 ? null : clip(frames.join("\n"), MOBILE_ERROR_STACK_MAX_LENGTH);
}

/**
 * Shapes any thrown value into a report that always fits the server's limits. It carries the
 * error's type and call frames only: no message, which can quote a draft or a server's reply, and
 * no folders, which name the device's app install.
 */
export function buildMobileErrorReport(input: {
  readonly id: string;
  readonly error: unknown;
  readonly kind: MobileErrorKind;
  readonly fatal: boolean;
  readonly occurredAt: Date;
  readonly context: MobileErrorContext;
}): MobileErrorReport {
  const { error, context } = input;
  return {
    id: input.id,
    kind: input.kind,
    fatal: input.fatal,
    name: error instanceof Error && error.name !== "" ? label(error.name) : null,
    stack: error instanceof Error ? scrubStack(error) : null,
    occurredAt: input.occurredAt.toISOString(),
    appVersion: label(context.appVersion),
    build: label(context.build),
    platform: clip(context.platform, LABEL_MAX_LENGTH),
    osVersion: label(context.osVersion),
    screen: label(context.screen),
  };
}
