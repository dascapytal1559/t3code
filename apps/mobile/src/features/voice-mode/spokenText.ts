import type { PreparedConnection } from "@t3tools/client-runtime/connection";

import { toSpeakableText } from "./speakableText";

/** Long enough for a provider to answer; past it the message is read as cleaned up on the phone. */
const REWRITE_TIMEOUT_MS = 20_000;
const REWRITE_MIN_CHARACTERS = 280;

/** Whether rewording would change much: short plain prose already reads well as it is. */
export function benefitsFromRewrite(markdown: string): boolean {
  return (
    markdown.length >= REWRITE_MIN_CHARACTERS ||
    /```|^\s*\|.*\|\s*$|^\s*([-*+]|\d+\.)\s/m.test(markdown)
  );
}

export interface SpokenTextDependencies {
  /** The connection to reword on, or null when rewording is off or cannot be reached. */
  readonly rewriteConnection: () => PreparedConnection | null;
  readonly rewrite: (
    prepared: PreparedConnection,
    markdown: string,
    signal: AbortSignal,
  ) => Promise<string>;
}

/**
 * A message's markdown as words to say. The phone always strips what a voice cannot read; with
 * rewording on, the agent's environment first rewrites the message for the ear. Never rejects:
 * a failed or slow rewrite falls back to the phone's own version.
 */
export async function prepareSpokenText(
  markdown: string,
  dependencies: SpokenTextDependencies,
): Promise<string> {
  const plain = toSpeakableText(markdown);
  const prepared = benefitsFromRewrite(markdown) ? dependencies.rewriteConnection() : null;
  if (prepared === null) return plain;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), REWRITE_TIMEOUT_MS);
  try {
    const rewritten = toSpeakableText(await dependencies.rewrite(prepared, markdown, abort.signal));
    return rewritten.trim().length > 0 ? rewritten : plain;
  } catch {
    return plain;
  } finally {
    clearTimeout(timeout);
  }
}
