/** Fork: the voice session's owner for a thread's quote comment, apart from the thread's own draft. */
export function citeCommentVoiceKey(threadKey: string): string {
  return `${threadKey}~cite-comment`;
}
