import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Fork: the phone app's push address, which it hands to each paired server. The server then
 * signs pushes for it with its own APNs key and sends them straight to Apple.
 */
export const PhonePushDeviceRegistration = Schema.Struct({
  /** Stable per app install; a second registration from it replaces the first. */
  deviceId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  label: Schema.String.check(Schema.isMaxLength(128)),
  /** The APNs topic: the app's bundle id. */
  bundleId: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  apsEnvironment: Schema.Literals(["sandbox", "production"]),
  pushToken: Schema.String.check(Schema.isPattern(/^[0-9a-fA-F]{32,512}$/)),
});
export type PhonePushDeviceRegistration = typeof PhonePushDeviceRegistration.Type;

export const PhonePushSetThreadAlertInput = Schema.Struct({
  threadId: ThreadId,
  on: Schema.Boolean,
});
export type PhonePushSetThreadAlertInput = typeof PhonePushSetThreadAlertInput.Type;

export const PhonePushRegisterResult = Schema.Struct({
  /** False until someone sets this server's APNs key; the device is kept either way. */
  keyConfigured: Schema.Boolean,
});
export type PhonePushRegisterResult = typeof PhonePushRegisterResult.Type;

export const PhonePushDevice = Schema.Struct({
  deviceId: Schema.String,
  label: Schema.String,
  apsEnvironment: Schema.Literals(["sandbox", "production"]),
  registeredAt: Schema.String,
});
export type PhonePushDevice = typeof PhonePushDevice.Type;

export const PhonePushStatus = Schema.Struct({
  key: Schema.NullOr(Schema.Struct({ keyId: Schema.String, teamId: Schema.String })),
  devices: Schema.Array(PhonePushDevice),
});
export type PhonePushStatus = typeof PhonePushStatus.Type;

const AppleId = Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/));

export const PhonePushSetKeyInput = Schema.Struct({
  /** Null removes the key. The server reads the `.p8` file itself, so the key is never sent. */
  key: Schema.NullOr(
    Schema.Struct({
      keyId: AppleId,
      teamId: AppleId,
      keyFilePath: TrimmedNonEmptyString,
    }),
  ),
});
export type PhonePushSetKeyInput = typeof PhonePushSetKeyInput.Type;

export const PhonePushSendResult = Schema.Struct({
  delivered: Schema.Int,
  failures: Schema.Array(Schema.Struct({ device: Schema.String, reason: Schema.String })),
});
export type PhonePushSendResult = typeof PhonePushSendResult.Type;

export class PhonePushError extends Schema.TaggedError<PhonePushError>()("PhonePushError", {
  reason: Schema.Literals(["no-key", "no-devices", "bad-key", "unreadable-key-file", "store"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
