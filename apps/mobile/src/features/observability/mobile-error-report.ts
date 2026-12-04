import {
  MOBILE_ERROR_MESSAGE_MAX_LENGTH,
  MOBILE_ERROR_STACK_MAX_LENGTH,
  type MobileErrorKind,
  type MobileErrorReport,
} from "@t3tools/contracts";

const LABEL_MAX_LENGTH = 128;

export interface MobileErrorContext {
  readonly appVersion: string | null;
  readonly build: string | null;
  readonly platform: string;
  readonly osVersion: string | null;
  readonly screen: string | null;
}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);
const label = (text: string | null) => (text === null ? null : clip(text, LABEL_MAX_LENGTH));

function describe(error: unknown): string {
  if (error instanceof Error) {
    return error.name && error.name !== "Error" ? `${error.name}: ${error.message}` : error.message;
  }
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/** Shapes any thrown value into a report that always fits the server's limits. */
export function buildMobileErrorReport(input: {
  readonly id: string;
  readonly error: unknown;
  readonly kind: MobileErrorKind;
  readonly fatal: boolean;
  readonly occurredAt: Date;
  readonly context: MobileErrorContext;
}): MobileErrorReport {
  const { error, context } = input;
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : null;
  return {
    id: input.id,
    kind: input.kind,
    fatal: input.fatal,
    message: clip(describe(error), MOBILE_ERROR_MESSAGE_MAX_LENGTH),
    stack: stack === null ? null : clip(stack, MOBILE_ERROR_STACK_MAX_LENGTH),
    occurredAt: input.occurredAt.toISOString(),
    appVersion: label(context.appVersion),
    build: label(context.build),
    platform: clip(context.platform, LABEL_MAX_LENGTH),
    osVersion: label(context.osVersion),
    screen: label(context.screen),
  };
}
