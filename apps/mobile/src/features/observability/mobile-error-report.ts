import {
  EnvironmentId,
  MOBILE_ERROR_MESSAGE_MAX_LENGTH,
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

// A path or URL: only its file name stays, since folders and hosts name the user and machines.
const LOCATION = /(^|[\s'"`(=<[,:])((?:[a-z][\w+.-]*:\/\/|~?\/)[^\s'"`()<>]+)/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const HANDLE = /(^|\s)@[\w.-]+/g;
const IP = /\b\d{1,3}(?:\.\d{1,3}){3}\b|\b(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{1,4}\b/gi;
const PRIVATE_HOST = /\b[\w-]+(?:\.[\w-]+)*\.(?:local|lan|home|internal|arpa|ts\.net)\b/gi;
// Quoted text is what messages interpolate: titles, labels, drafts, replies. Code names stay.
const QUOTED = /"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|`[^`\n]*`/g;
// An apostrophe inside a word, as in "can't", opens no quote.
const SINGLE_QUOTED = /(^|[^\w])'([^'\n]*)'/g;
const IDENTIFIER = /^[A-Za-z_$][\w$.-]{0,63}$/;
const LONG_NUMBER = /\+?\d[\d ().-]{6,}\d/g;
// A capitalized word inside a sentence is usually a name; code names are camelCase or all caps.
const CAPITALIZED = /[A-Z][a-z]+(?:['’]s)?(?![A-Za-z0-9_])/g;
const SENTENCE_START = /(?:^|[.!?:;\n→])[ \t]*$/;

function scrubMessage(text: string): string | null {
  const scrubbed = text
    .replace(LOCATION, (_match, lead: string, location: string) => {
      const path = location.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "").split(/[?#]/)[0] ?? "";
      const file = path.slice(path.lastIndexOf("/") + 1);
      return `${lead}…/${/[^.]\.[^.]/.test(file) ? file : ""}`;
    })
    .replace(EMAIL, "…")
    .replace(HANDLE, "$1@…")
    .replace(IP, "…")
    .replace(PRIVATE_HOST, "…")
    .replace(QUOTED, (quoted) =>
      IDENTIFIER.test(quoted.slice(1, -1)) ? quoted : `${quoted[0]}…${quoted[quoted.length - 1]}`,
    )
    .replace(SINGLE_QUOTED, (quoted, lead: string, inner: string) =>
      IDENTIFIER.test(inner) ? quoted : `${lead}'…'`,
    )
    .replace(LONG_NUMBER, "…")
    .replace(CAPITALIZED, (word, offset: number, whole: string) =>
      /[A-Za-z0-9_$]/.test(whole[offset - 1] ?? "") || SENTENCE_START.test(whole.slice(0, offset))
        ? word
        : "…",
    )
    .replace(/\s*\n\s*/g, " ")
    .trim();
  return scrubbed === "" ? null : clip(scrubbed, MOBILE_ERROR_MESSAGE_MAX_LENGTH);
}

const messageOf = (error: Error) =>
  typeof error.message === "string" ? scrubMessage(error.message) : null;

const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/** What caused the error, outermost first: an Effect error's cause, or a native module's. */
function causeChain(error: Error): string | null {
  const lines: string[] = [];
  const seen = new Set<unknown>([error]);
  let cause: unknown = error.cause;
  while (cause instanceof Error && !seen.has(cause) && lines.length < 5) {
    seen.add(cause);
    const code: unknown = Reflect.get(cause, "code");
    const type = `${clip(cause.name || "Error", LABEL_MAX_LENGTH)}${typeof code === "string" && ERROR_CODE.test(code) ? ` (${code})` : ""}`;
    const message = messageOf(cause);
    lines.push(message === null ? type : `${type}: ${message}`);
    cause = cause.cause;
  }
  return lines.length === 0 ? null : clip(lines.join("\n"), MOBILE_ERROR_MESSAGE_MAX_LENGTH);
}

/**
 * Shapes any thrown value into a report that always fits the server's limits. It carries the
 * error's type, call frames, and its own and its causes' messages, with what can name a person, a
 * machine or a place cut out (a message can quote a draft, a server's reply or a machine's name),
 * and no folders, which name the device's app install. Lowercase free text in a message stays.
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
    message: error instanceof Error ? messageOf(error) : null,
    cause: error instanceof Error ? causeChain(error) : null,
    stack: error instanceof Error ? scrubStack(error) : null,
    occurredAt: input.occurredAt.toISOString(),
    appVersion: label(context.appVersion),
    build: label(context.build),
    platform: clip(context.platform, LABEL_MAX_LENGTH),
    osVersion: label(context.osVersion),
    screen: label(context.screen),
  };
}
