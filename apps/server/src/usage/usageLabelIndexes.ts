// The label pass's lookups and the fork indexes that serve them (`forkSchema.ts`). The planner uses
// an expression or partial index only when the query spells the same text, so both read it here.
// `json_valid` comes first so a row whose payload is not JSON stays insertable and unindexed.

const payload = (table: string | undefined) =>
  table === undefined ? "payload_json" : `${table}.payload_json`;

/** A reply typed on a crew box: a user message in its coordinator's chat. */
export const crewReplyCondition = (table?: string) =>
  `json_valid(${payload(table)}) AND json_extract(${payload(table)}, '$.crewNote.kind') = 'reply'`;

/** A provider thread's native session id. */
export const NATIVE_ID = `json_extract(payload_json, '$.nativeThreadRef.nativeId')`;

/** A thread's FirstMate task, from its bound environment. */
export const FM_TASK_ID = `json_extract(payload_json, '$.environment.FM_TASK_ID')`;
