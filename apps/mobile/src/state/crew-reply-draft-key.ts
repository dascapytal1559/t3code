/** Fork: a worker's reply box keeps its own draft, so words meant for FirstMate never reach the worker's composer. */
export function crewReplyDraftKey(threadKey: string): string {
  return `${threadKey}~crew-reply`;
}
