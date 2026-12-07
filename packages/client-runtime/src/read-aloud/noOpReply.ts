const NO_OP_REPLY = /^captain, shipshape\.?$/i;

/**
 * FirstMate's whole reply to a turn with nothing to report. It is never voiced: no rewrite, no
 * speech, no sound. A reply that only contains the phrase among other words is read as usual.
 */
export function isNoOpReply(markdown: string): boolean {
  return NO_OP_REPLY.test(markdown.trim());
}
