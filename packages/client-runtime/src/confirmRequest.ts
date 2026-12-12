// oxlint-disable effecttsgo/global-timers -- A card polls from React, outside an Effect runtime.
// Fork: a confirm card's side of the archive's contract ("life-archive/confirm/1"): what the owner
// is shown, what his device signs, and enrolling that device.
import type {
  ConfirmRequestAsk,
  ConfirmRequestReply,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

const FORMAT = "life-archive/confirm/1";
/** The archive waits 24 hours for an answer, then counts down. */
const REQUEST_LIFETIME_MS = 24 * 60 * 60 * 1000 + 60_000;

type SecretRequestItem = Extract<OrchestrationV2TurnItem, { readonly type: "secret_request" }>;
export type ConfirmRequestItem = SecretRequestItem & { readonly confirmUrl: string };

export const isConfirmRequest = (item: OrchestrationV2TurnItem): item is ConfirmRequestItem =>
  item.type === "secret_request" && item.confirmUrl !== undefined;

/**
 * A card still lives while its request can: the agent's wait ends long before the archive's, so a
 * card its agent gave up on still confirms. `null` is a live card; a string is the row it became.
 */
export function confirmRequestRow(
  item: ConfirmRequestItem,
  visibility: "local" | "inherited" | "synthetic",
  now: number,
  resolve: M = mFallback,
): string | null {
  if (visibility !== "local") {
    return `${item.label} · ${resolve(msg("Waiting for an answer in the original thread"))}`;
  }
  if (item.confirmUrl.endsWith("/devices") || item.secretStatus === "pending") return null;
  if (item.secretStatus !== "cancelled") return item.label;
  const askedAt = DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
  return now - askedAt < REQUEST_LIFETIME_MS
    ? null
    : `${item.label} · ${resolve(msg("Request ended"))}`;
}

/** Which archive a device is enrolled with: two environments may both call theirs localhost. */
export const confirmArchiveId = (environmentId: string, confirmUrl: string) =>
  `${environmentId} ${confirmUrl.replace(/\/life-archive\/api\/.*$/, "")}`;

const ConfirmStatement = Schema.Struct({
  format: Schema.Literal(FORMAT),
  title: Schema.String,
  fields: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  body: Schema.String,
  button: Schema.String,
  prompt: Schema.String,
  expires: Schema.String,
  id: Schema.String,
  sha256: Schema.String,
});
export type ConfirmStatement = typeof ConfirmStatement.Type;

// A key the card does not know is something it cannot show, so it refuses the whole statement.
const decodeStatement = Schema.decodeUnknownOption(Schema.fromJsonString(ConfirmStatement), {
  onExcessProperty: "error",
});
const decodeStanding = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      format: Schema.Literal(FORMAT),
      state: Schema.Literals(["waiting", "confirmed", "ended"]),
      statement: Schema.optionalKey(Schema.String),
      stopInMs: Schema.optionalKey(Schema.Finite),
      outcome: Schema.optionalKey(Schema.String),
      said: Schema.optionalKey(Schema.String),
    }),
  ),
);
const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String })),
);
const decodeEnrollment = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      device: Schema.String,
      code: Schema.optionalKey(Schema.String),
      enrolled: Schema.Boolean,
    }),
  ),
);

export type ConfirmStanding =
  | { readonly kind: "loading" }
  | { readonly kind: "unreachable" }
  /** The statement is in a format this build does not know. */
  | { readonly kind: "update" }
  /** The card only sets this device up. */
  | { readonly kind: "setup" }
  | { readonly kind: "waiting"; readonly raw: string; readonly statement: ConfirmStatement }
  | {
      readonly kind: "confirmed";
      readonly statement: ConfirmStatement;
      readonly secondsLeft: number;
    }
  | { readonly kind: "ended"; readonly outcome: string; readonly said: string };

/** What the archive answered about a request. `raw` is the string to sign, exactly as it came. */
export function readConfirmStanding(reply: ConfirmRequestReply): ConfirmStanding {
  if (reply.status === 404) {
    const refusal = decodeRefusal(reply.body);
    return Option.isSome(refusal)
      ? { kind: "ended", outcome: "not-done", said: refusal.value.error }
      : { kind: "unreachable" };
  }
  if (reply.status !== 200) return { kind: "unreachable" };
  const standing = Option.getOrUndefined(decodeStanding(reply.body));
  if (standing === undefined) return { kind: "update" };
  if (standing.state === "ended") {
    return standing.said === undefined
      ? { kind: "update" }
      : { kind: "ended", outcome: standing.outcome ?? "unclear", said: standing.said };
  }
  const raw = standing.statement;
  const statement = raw === undefined ? undefined : Option.getOrUndefined(decodeStatement(raw));
  if (raw === undefined || statement === undefined) return { kind: "update" };
  return standing.state === "waiting"
    ? { kind: "waiting", raw, statement }
    : {
        kind: "confirmed",
        statement,
        secondsLeft: Math.max(0, Math.ceil((standing.stopInMs ?? 0) / 1000)),
      };
}

/** What a device keeps of its enrolment. `key` is useful only to the Secure Enclave that made it. */
export const ConfirmEnrollment = Schema.Struct({
  key: Schema.String,
  device: Schema.String,
  code: Schema.String,
  enrolled: Schema.Boolean,
});
export type ConfirmEnrollment = typeof ConfirmEnrollment.Type;

export type ConfirmSignature =
  | { readonly ok: true; readonly signature: string }
  /** `message` is the system's own words; empty when the owner closed the prompt. */
  | { readonly ok: false; readonly message: string };

/** The device's Secure Enclave: a new key each `makeKey`, and one system prompt each `sign`. */
export interface ConfirmDevice {
  /** The kind, such as iPhone, as the archive lists it. */
  readonly name: string;
  readonly makeKey: () => Promise<{ readonly key: string; readonly publicKey: string }>;
  readonly sign: (input: {
    readonly key: string;
    readonly statement: string;
    readonly prompt: string;
  }) => Promise<ConfirmSignature>;
}

export interface ConfirmEnrollmentStore {
  readonly read: () => Promise<ConfirmEnrollment | null>;
  readonly write: (enrollment: ConfirmEnrollment | null) => Promise<void>;
}

const EnrollmentRecord = Schema.fromJsonString(Schema.Record(Schema.String, ConfirmEnrollment));
const decodeEnrollments = Schema.decodeUnknownOption(EnrollmentRecord);
const encodeEnrollments = Schema.encodeSync(EnrollmentRecord);

/** One archive's enrolment inside the one string where a device keeps them all. */
export function confirmEnrollmentStore(
  archiveId: string,
  slot: {
    readonly get: () => Promise<string | null>;
    readonly set: (value: string) => Promise<void>;
  },
): ConfirmEnrollmentStore {
  const all = async () => Option.getOrElse(decodeEnrollments(await slot.get()), () => ({}));
  return {
    read: async () => Object.entries(await all()).find(([id]) => id === archiveId)?.[1] ?? null,
    write: async (enrollment) => {
      const others = Object.entries(await all()).filter(([id]) => id !== archiveId);
      await slot.set(
        encodeEnrollments(
          Object.fromEntries(
            enrollment === null ? others : [...others, [archiveId, enrollment] as const],
          ),
        ),
      );
    },
  };
}

export type ConfirmProblem =
  | { readonly kind: "unreachable" }
  | { readonly kind: "failed" }
  /** The archive's words, or the system's. */
  | { readonly kind: "said"; readonly text: string };

export interface ConfirmCardState {
  readonly standing: ConfirmStanding;
  readonly device:
    | { readonly kind: "loading" | "unsupported" | "none" | "enrolled" }
    | { readonly kind: "pending"; readonly code: string };
  readonly busy: boolean;
  readonly problem: ConfirmProblem | null;
  /** The last signature was refused or could not be made: the key may be gone. */
  readonly setUpAgain: boolean;
}

export function confirmProblemText(problem: ConfirmProblem, resolve: M = mFallback): string {
  switch (problem.kind) {
    case "unreachable":
      return resolve(msg("Could not reach the life archive. Try again."));
    case "failed":
      return resolve(msg("That did not work. Try again."));
    case "said":
      return problem.text;
  }
}

export interface ConfirmCard {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getState: () => ConfirmCardState;
  /** Starts reading and polling; the returned function stops it. */
  readonly start: () => () => void;
  /** Signs the statement the owner was shown, after the system's own prompt. */
  readonly confirm: (shown: Extract<ConfirmStanding, { kind: "waiting" }>) => Promise<void>;
  readonly reject: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly setUp: () => Promise<void>;
}

export function createConfirmCard(options: {
  readonly confirmUrl: string;
  /** Rejects when the server could not reach the archive. */
  readonly ask: (ask: ConfirmRequestAsk) => Promise<ConfirmRequestReply>;
  /** Absent where there is no Secure Enclave to ask, such as a browser tab. */
  readonly device: ConfirmDevice | null;
  readonly store: ConfirmEnrollmentStore;
}): ConfirmCard {
  const { ask, device, store } = options;
  const setupOnly = options.confirmUrl.endsWith("/devices");
  const listeners = new Set<() => void>();
  let state: ConfirmCardState = {
    standing: { kind: setupOnly ? "setup" : "loading" },
    device: { kind: device === null ? "unsupported" : "loading" },
    busy: false,
    problem: null,
    setUpAgain: false,
  };
  let enrollment: ConfirmEnrollment | null = null;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Later asks outdate earlier ones' answers, so a slow poll never undoes a press.
  let asked = 0;

  const update = (change: Partial<ConfirmCardState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };

  const keep = async (next: ConfirmEnrollment | null) => {
    await store.write(next);
    enrollment = next;
    showEnrollment();
  };
  const showEnrollment = () => {
    if (device === null) return;
    update({
      device:
        enrollment === null
          ? { kind: "none" }
          : enrollment.enrolled
            ? { kind: "enrolled" }
            : { kind: "pending", code: enrollment.code },
    });
  };

  const look = async () => {
    const turn = ++asked;
    const standing = await ask({ type: "standing" }).then(
      readConfirmStanding,
      (): ConfirmStanding => ({ kind: "unreachable" }),
    );
    if (turn !== asked) return;
    // One missed look is no reason to take the words off the screen.
    if (standing.kind === "unreachable" && state.standing.kind !== "loading") return;
    update({ standing });
  };
  const lookAtDevice = async (pending: ConfirmEnrollment) => {
    const reply = await ask({ type: "device", device: pending.device }).catch(() => null);
    if (reply === null || enrollment !== pending) return;
    if (reply.status === 404) return keep(null);
    const answer = Option.getOrUndefined(decodeEnrollment(reply.body));
    if (reply.status === 200 && answer?.enrolled === true) {
      await keep({ ...pending, enrolled: true });
    }
  };

  const tick = async () => {
    const { kind } = state.standing;
    const open = kind !== "setup" && kind !== "update" && kind !== "ended";
    const pending = enrollment !== null && !enrollment.enrolled ? enrollment : null;
    await Promise.all([
      open ? look() : undefined,
      pending === null ? undefined : lookAtDevice(pending),
    ]);
    schedule();
  };
  const schedule = () => {
    clearTimeout(timer);
    if (!running) return;
    const { kind } = state.standing;
    const settled = kind === "setup" || kind === "update" || kind === "ended";
    if (settled && state.device.kind !== "pending") return;
    timer = setTimeout(
      () => void tick(),
      kind === "confirmed" ? 1_000 : state.device.kind === "pending" ? 2_000 : 5_000,
    );
  };

  /** One press at a time, its failure on the card. */
  const press = async (act: () => Promise<void>) => {
    if (state.busy) return;
    update({ busy: true, problem: null });
    try {
      await act();
    } catch {
      update({ problem: { kind: "unreachable" } });
    } finally {
      update({ busy: false });
      schedule();
    }
  };
  const refused = (reply: ConfirmRequestReply): ConfirmProblem => {
    const refusal = decodeRefusal(reply.body);
    return Option.isSome(refusal)
      ? { kind: "said", text: refusal.value.error }
      : { kind: "failed" };
  };
  const answered = async (message: ConfirmRequestAsk) => {
    const turn = ++asked;
    const reply = await ask(message);
    if (reply.status === 200) {
      // An answer an even later look outdated says the same or less.
      if (turn === asked) update({ standing: readConfirmStanding(reply), setUpAgain: false });
      return;
    }
    update({ problem: refused(reply), setUpAgain: reply.status === 403 });
    // Someone else answered first, so this card's buttons are old.
    if (reply.status === 409) await look();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    start: () => {
      running = true;
      void store
        .read()
        .catch(() => null)
        .then((kept) => {
          enrollment ??= kept;
          showEnrollment();
        })
        .then(tick);
      return () => {
        running = false;
        clearTimeout(timer);
      };
    },
    confirm: (shown) =>
      press(async () => {
        if (device === null || enrollment === null) return;
        const { device: id, key } = enrollment;
        const signed = await device.sign({
          key,
          statement: shown.raw,
          prompt: shown.statement.prompt,
        });
        if (signed.ok) {
          await answered({ type: "confirm", device: id, signature: signed.signature });
        } else if (signed.message !== "") {
          update({ problem: { kind: "said", text: signed.message }, setUpAgain: true });
        }
      }),
    reject: () => press(() => answered({ type: "reject" })),
    stop: () => press(() => answered({ type: "stop" })),
    setUp: () =>
      press(async () => {
        if (device === null) return;
        const made = await device.makeKey().catch((cause: unknown) => {
          update({
            problem:
              cause instanceof Error ? { kind: "said", text: cause.message } : { kind: "failed" },
          });
          return null;
        });
        if (made === null) return;
        const reply = await ask({
          type: "enroll",
          name: device.name,
          publicKey: made.publicKey,
        });
        const answer = Option.getOrUndefined(decodeEnrollment(reply.body));
        if (reply.status >= 300 || answer === undefined) {
          update({ problem: refused(reply) });
          return;
        }
        await keep({
          key: made.key,
          device: answer.device,
          code: answer.code ?? "",
          enrolled: answer.enrolled,
        });
        update({ setUpAgain: false });
      }),
  };
}
