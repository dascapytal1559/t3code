// oxlint-disable effecttsgo/global-timers -- Reading aloud runs in web and native clients, outside an Effect runtime.
import { mFallback, type M } from "gt-i18n";

import type { PreparedConnection } from "../connection/model.ts";
import { isNoOpReply } from "./noOpReply.ts";
import { toSpeakableText } from "./speakableText.ts";
import { untilAborted } from "./untilAborted.ts";

/** Long enough for a provider to answer; past it the message is read as cleaned up on the device. */
const REWRITE_TIMEOUT_MS = 20_000;
/**
 * A voice that performs cues has every message reworded, short ones included, so the wait is
 * kept short: past it the message is read plainly, still correct.
 */
const PERFORMANCE_TIMEOUT_MS = 5_000;
const REWRITE_MIN_CHARACTERS = 280;

/** Whether rewording would change much: short plain prose already reads well as it is. */
export function benefitsFromRewrite(markdown: string): boolean {
  return (
    markdown.length >= REWRITE_MIN_CHARACTERS ||
    /```|^\s*\|.*\|\s*$|^\s*([-*+]|\d+\.)\s/m.test(markdown)
  );
}

export interface SpokenTextDependencies {
  /** Whether long or structured messages are reworded for every voice (Settings, Voice). */
  readonly rewriteEnabled: () => boolean;
  /** The voice that will read the message when it performs cues, which it is reworded to place. */
  readonly performer: () => Promise<string | null>;
  /** The connection to reword on, or null when it cannot be reached. */
  readonly rewriteConnection: () => PreparedConnection | null;
  readonly rewrite: (
    prepared: PreparedConnection,
    markdown: string,
    voiceId: string | undefined,
    signal: AbortSignal,
  ) => Promise<string>;
}

/**
 * A message's markdown as words to say. The device always strips what a voice cannot read; with
 * rewording on, or for a voice that performs cues, the agent's environment first rewrites the
 * message for the ear. Never rejects: a failed or slow rewrite falls back to the device's own
 * version. A no-op reply is nothing to say: it comes back empty, with no rewrite asked for.
 */
export async function prepareSpokenText(
  markdown: string,
  dependencies: SpokenTextDependencies,
  resolve: M = mFallback,
): Promise<string> {
  if (isNoOpReply(markdown)) return "";
  const plain = toSpeakableText(markdown, resolve);
  const performance = new AbortController();
  const rewording = new AbortController();
  const timeouts = [
    setTimeout(() => performance.abort(), PERFORMANCE_TIMEOUT_MS),
    setTimeout(() => rewording.abort(), REWRITE_TIMEOUT_MS),
  ];
  try {
    const performer = await untilAborted(dependencies.performer(), performance.signal).catch(
      () => null,
    );
    const wanted =
      performer !== null || (dependencies.rewriteEnabled() && benefitsFromRewrite(markdown));
    const prepared = wanted ? dependencies.rewriteConnection() : null;
    if (prepared === null) return plain;
    const signal = performer === null ? rewording.signal : performance.signal;
    const rewritten = toSpeakableText(
      await dependencies.rewrite(prepared, markdown, performer ?? undefined, signal),
      resolve,
    );
    return rewritten.trim().length > 0 ? rewritten : plain;
  } catch {
    return plain;
  } finally {
    for (const timeout of timeouts) clearTimeout(timeout);
  }
}
