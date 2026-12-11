import * as Schema from "effect/Schema";

import { ThreadId, TurnItemId } from "./baseSchemas.ts";

/**
 * A life-archive confirm address, the only kind a confirm card reaches: a request to send, or the
 * archive's `devices`, to set a device up before there is one.
 */
export const ConfirmRequestUrl = Schema.String.check(
  Schema.isPattern(/^https?:\/\/[^/?#@\s]+\/life-archive\/api\/m\/mail\/(?:sends\/\d+|devices)$/),
);

/** A device's ask, which the server carries to the archive unread; the archive checks it. */
export const ConfirmRequestAsk = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["standing", "reject", "stop"]) }),
  Schema.Struct({
    type: Schema.Literal("confirm"),
    device: Schema.String,
    signature: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("enroll"),
    name: Schema.String,
    publicKey: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("device"), device: Schema.String }),
]);
export type ConfirmRequestAsk = typeof ConfirmRequestAsk.Type;

export const ConfirmRequestAskInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  ask: ConfirmRequestAsk,
});
export type ConfirmRequestAskInput = typeof ConfirmRequestAskInput.Type;

/** The archive's answer as it came, so a device alone decides what it can read. */
export const ConfirmRequestReply = Schema.Struct({ status: Schema.Int, body: Schema.String });
export type ConfirmRequestReply = typeof ConfirmRequestReply.Type;

const CONFIRM_REQUEST_FAILURE_MESSAGES = {
  not_found: "This confirm request no longer exists.",
  unreachable: "Could not reach the life archive.",
} as const;

export class ConfirmRequestError extends Schema.TaggedError<ConfirmRequestError>()(
  "ConfirmRequestError",
  {
    reason: Schema.Literals(["not_found", "unreachable"]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return CONFIRM_REQUEST_FAILURE_MESSAGES[this.reason];
  }
}
