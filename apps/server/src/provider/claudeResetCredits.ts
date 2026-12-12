import type {
  ProviderConsumeResetCreditOutcome,
  ServerProviderResetCreditKind,
  ServerProviderResetCreditOption,
  ServerProviderResetCredits,
} from "@t3tools/contracts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's Digest is effectful; the Keychain entry name stays a plain function.
import * as NodeCrypto from "node:crypto";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { claudeOauthUsageRateLimits } from "./claudeUsageLimits.ts";

const API_BASE = "https://api.anthropic.com";
const PROGRAM = "cedar_ember";
const GRANT_ID = /^[a-z0-9_-]{1,40}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const COMPLETE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const Credentials = Schema.Struct({
  claudeAiOauth: Schema.optional(Schema.Struct({ accessToken: Schema.optional(Schema.String) })),
});
const Config = Schema.Struct({
  oauthAccount: Schema.optional(
    Schema.Struct({
      organizationUuid: Schema.optional(Schema.String),
      accountUuid: Schema.optional(Schema.Unknown),
    }),
  ),
});
const Grant = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(GRANT_ID)),
  resets_left: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  ends_at: Schema.optional(Schema.NullOr(Schema.String)),
  paused: Schema.optional(Schema.Boolean),
  usable_now: Schema.optional(Schema.Boolean),
  clears: Schema.optional(Schema.Array(Schema.Unknown)),
  type: Schema.optional(Schema.Unknown),
  gives_back_weekly: Schema.optional(Schema.Boolean),
});
const decodeGrant = Schema.decodeUnknownOption(Grant);
const CedarEmber = Schema.Struct({
  eligible: Schema.Boolean,
  grants: Schema.optional(Schema.Array(Schema.Unknown)),
  next_grant_id: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeUsageResponse = Schema.decodeUnknownOption(
  Schema.Struct({ cedar_ember: Schema.optional(Schema.NullOr(Schema.Unknown)) }),
);
const decodeCedarEmber = Schema.decodeUnknownOption(CedarEmber);
const ClaimResponse = Schema.Struct({
  result: Schema.Literals([
    "reset",
    "already_used",
    "not_limited",
    "cooldown",
    "ineligible",
    "unavailable",
  ]),
});

const RESET_CREDIT_FAILURES = {
  malformedCredit: "Claude returned a malformed reset credit.",
  loginUnreadable: "Claude could not read its login.",
  accountUnreadable: "Claude could not read its account.",
  signedOut: "Sign in to Claude again to redeem resets.",
  rateLimited: "Claude is rate limiting resets. Try again soon.",
  coolingDown: "Claude resets are cooling down. Try again later.",
  unconfirmed:
    "Claude could not confirm the reset. If you are still limited in a moment, try again.",
  requestFailed: "Claude could not redeem the reset.",
} as const;

class ClaudeResetCreditError extends Schema.TaggedError<ClaudeResetCreditError>()(
  "ClaudeResetCreditError",
  {
    reason: Schema.Literals(
      Object.keys(RESET_CREDIT_FAILURES) as Array<keyof typeof RESET_CREDIT_FAILURES>,
    ),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return RESET_CREDIT_FAILURES[this.reason];
  }
}

const isClaudeResetCreditError = Schema.is(ClaudeResetCreditError);

/** Retry unanswered or unconfirmed claims with the same request ID. */
export const isSettledClaudeResetCreditFailure = (error: unknown) =>
  isClaudeResetCreditError(error) &&
  error.reason !== "requestFailed" &&
  error.reason !== "unconfirmed";

const isFutureTimestamp = (value: string, nowMs: number) => {
  if (!COMPLETE_TIMESTAMP.test(value)) return false;
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return (
    Date.parse(value) > nowMs && Date.UTC(year!, month! - 1, day!) <= Date.UTC(year!, month!, 0)
  );
};

// Claude Code's own grouping: a grant that gives back weekly usage is a Fable reset, else its
// declared type, else what it clears.
const RESET_KINDS = {
  session: { label: "5-hour reset", description: "Refills your 5-hour limit." },
  weekly: { label: "Weekly reset", description: "Refills your weekly limit." },
  fable: {
    label: "Fable reset",
    description:
      "Refills your Fable allowance and gives back what Fable used on your weekly limit. It doesn't reset your whole week.",
  },
  full: { label: "Full reset", description: "Refills your 5-hour and weekly limits." },
} as const satisfies Record<ServerProviderResetCreditKind, unknown>;
type ResetKind = keyof typeof RESET_KINDS;

const grantKind = (grant: typeof Grant.Type): ResetKind => {
  if (grant.gives_back_weekly) return "fable";
  if (grant.type === "session" || grant.type === "weekly" || grant.type === "full") {
    return grant.type;
  }
  const clears = grant.clears ?? [];
  const session = clears.includes("five_hour");
  const other = clears.some((limit) => limit !== "five_hour");
  return session && !other ? "session" : other && !session ? "weekly" : "full";
};

export function claudeResetCreditsToContract(
  block: unknown,
  checkedAt: string,
  nowMs: number,
): ServerProviderResetCredits | undefined {
  const parsed = decodeCedarEmber(block);
  if (Option.isNone(parsed) || !parsed.value.eligible) return undefined;
  const live = (parsed.value.grants ?? [])
    .flatMap((raw) => Option.toArray(decodeGrant(raw)))
    .filter(
      (grant) =>
        !grant.paused &&
        grant.usable_now &&
        (grant.ends_at == null || isFutureTimestamp(grant.ends_at, nowMs)),
    );
  const next = live.find((grant) => grant.id === parsed.value.next_grant_id);
  const expiresAt = (grant: typeof Grant.Type | undefined) => {
    const at = grant?.ends_at ? DateTime.make(grant.ends_at) : Option.none();
    return Option.isSome(at) ? DateTime.formatIso(at.value) : undefined;
  };
  const byKind = new Map<ResetKind, Array<typeof Grant.Type>>();
  for (const grant of live) {
    if (grant.resets_left === 0) continue;
    const kind = grantKind(grant);
    byKind.set(kind, [...(byKind.get(kind) ?? []), grant]);
  }
  const options = (Object.keys(RESET_KINDS) as Array<ResetKind>).flatMap(
    (kind): Array<ServerProviderResetCreditOption> => {
      const grants = byKind.get(kind);
      const target = grants?.[0];
      if (!grants || !target) return [];
      const optionExpiresAt = expiresAt(target);
      return [
        {
          creditId: target.id,
          kind,
          ...RESET_KINDS[kind],
          availableCount: grants.reduce((sum, grant) => sum + grant.resets_left, 0),
          ...(optionExpiresAt ? { expiresAt: optionExpiresAt } : {}),
        },
      ];
    },
  );
  const nextExpiresAt = expiresAt(next);
  return {
    checkedAt,
    availableCount: next ? live.reduce((sum, grant) => sum + grant.resets_left, 0) : 0,
    ...(nextExpiresAt ? { nextExpiresAt } : {}),
    ...(next ? { nextCreditId: next.id } : {}),
    ...(next ? { options } : {}),
  };
}

const readJson = Effect.fn("claudeResetCredits.readJson")(function* <S extends Schema.Top>(
  schema: S,
  file: string,
) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(file).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed("{}") : Effect.fail(error),
    }),
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))),
  );
});

// Fork: Claude Code's macOS login lives in the Keychain, one entry per config folder. Mirrors the
// CLI's own naming (prod OAuth only): `-<sha256(folder)[0..8]>` whenever CLAUDE_CONFIG_DIR is set.
export const claudeKeychainService = (environment: NodeJS.ProcessEnv) => {
  const folder = environment.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? environment.CLAUDE_CONFIG_DIR;
  if (!folder) return "Claude Code-credentials";
  const hash = NodeCrypto.createHash("sha256").update(folder.normalize("NFC")).digest("hex");
  return `Claude Code-credentials-${hash.slice(0, 8)}`;
};

const KEYCHAIN_ACCOUNT = /^[a-zA-Z0-9._-]+$/;
const decodeCredentialsJson = Schema.decodeUnknownOption(Schema.fromJsonString(Credentials));

// Only the access token leaves this function; the entry's refresh token is never kept, logged or
// refreshed. Failures carry no stdout, so the secret cannot reach an error, log or span.
const readKeychainAccessToken = Effect.fn("claudeResetCredits.readKeychainAccessToken")(
  function* (environment: NodeJS.ProcessEnv) {
    const user = environment.USER || (yield* HostProcess.Username) || "";
    const account = KEYCHAIN_ACCOUNT.test(user) ? user : "claude-code-user";
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const stdout = yield* spawner.string(
      ChildProcess.make(
        "/usr/bin/security",
        ["find-generic-password", "-a", account, "-s", claudeKeychainService(environment), "-w"],
        { stdin: "ignore", stderr: "ignore" },
      ),
    );
    const credentials = decodeCredentialsJson(stdout.trim());
    return Option.isSome(credentials)
      ? credentials.value.claudeAiOauth?.accessToken?.trim() || undefined
      : undefined;
  },
  Effect.timeout("10 seconds"),
  Effect.orElseSucceed(() => undefined),
);

const readAccessToken = Effect.fn("claudeResetCredits.readAccessToken")(function* (
  configDir: string,
  cliEnvironment: NodeJS.ProcessEnv,
) {
  if ((yield* HostProcess.Platform) === "darwin") {
    return yield* readKeychainAccessToken(cliEnvironment);
  }
  const path = yield* Path.Path;
  const credentials = yield* readJson(Credentials, path.join(configDir, ".credentials.json"));
  return credentials.claudeAiOauth?.accessToken?.trim() || undefined;
});

const withClaudeHeaders = (token: string, version: string) =>
  HttpClientRequest.setHeaders({
    authorization: `Bearer ${token}`,
    "anthropic-beta": "oauth-2025-04-20",
    "user-agent": `claude-cli/${version} (external, cli)`,
  });

interface ClaudeOauthUsageRead {
  readonly at: DateTime.Utc;
  readonly body: unknown;
}

const fetchClaudeOauthUsage = Effect.fn("readClaudeOauthUsage")(
  function* (configDir: string, version: string, cliEnvironment: NodeJS.ProcessEnv) {
    const token = yield* readAccessToken(configDir, cliEnvironment);
    if (!token) return undefined;
    const client = yield* HttpClient.HttpClient;
    const at = yield* DateTime.now;
    const response = yield* client.execute(
      HttpClientRequest.get(`${API_BASE}/api/oauth/usage`, {
        urlParams: { cedar_ember: "1", skip_spend: "1" },
      }).pipe(withClaudeHeaders(token, version)),
    );
    const body: unknown = yield* (yield* HttpClientResponse.filterStatusOk(response)).json;
    return { at, body } satisfies ClaudeOauthUsageRead;
  },
  Effect.timeout("10 seconds"),
  Effect.orElseSucceed(() => undefined),
);

const resetCreditsAt = (read: ClaudeOauthUsageRead, now: DateTime.Utc) =>
  claudeResetCreditsToContract(
    Option.getOrUndefined(decodeUsageResponse(read.body))?.cedar_ember,
    DateTime.formatIso(read.at),
    DateTime.toEpochMillis(now),
  );

export interface ClaudeOauthUsage {
  /** Absent when this check's read failed and only an earlier read's banked resets are known. */
  readonly windows:
    | {
        readonly checkedAt: string;
        readonly rateLimits: ReturnType<typeof claudeOauthUsageRateLimits>;
      }
    | undefined;
  readonly resetCredits: ServerProviderResetCredits | undefined;
}

/** One usage read yields both the account's windows and its banked resets. */
const toClaudeOauthUsage = (read: ClaudeOauthUsageRead): ClaudeOauthUsage => ({
  windows: {
    checkedAt: DateTime.formatIso(read.at),
    rateLimits: claudeOauthUsageRateLimits(read.body),
  },
  resetCredits: resetCreditsAt(read, read.at),
});

export const readClaudeOauthAccount = (accountConfigPath: string) =>
  readJson(Config, accountConfigPath).pipe(
    Effect.map((config) => config.oauthAccount),
    Effect.orElseSucceed(() => undefined),
  );

export const readClaudeOrganizationId = (accountConfigPath: string) =>
  readClaudeOauthAccount(accountConfigPath).pipe(
    Effect.map((account) => account?.organizationUuid?.trim() || undefined),
  );

export const claudeAccountConfigPath = Effect.fn("claudeAccountConfigPath")(function* (
  configDir: string | undefined,
) {
  const path = yield* Path.Path;
  return configDir
    ? path.join(configDir, ".claude.json")
    : path.join(yield* HostProcess.HomeDirectory, ".claude.json");
});

const CLAIM_OUTCOMES = {
  reset: "reset",
  not_limited: "nothingToReset",
  already_used: "alreadyRedeemed",
  ineligible: "noCredit",
} as const satisfies Record<string, ProviderConsumeResetCreditOutcome>;

/** requestId is the claim's idempotency key. */
export const consumeClaudeResetCredit = Effect.fn("consumeClaudeResetCredit")(function* (input: {
  readonly configDir: string;
  readonly cliEnvironment: NodeJS.ProcessEnv;
  readonly accountConfigPath: string;
  readonly version: string;
  readonly grantId: string;
  readonly requestId: string;
}) {
  if (!GRANT_ID.test(input.grantId) || !REQUEST_ID.test(input.requestId)) {
    return yield* new ClaudeResetCreditError({ reason: "malformedCredit" });
  }
  const token = yield* readAccessToken(input.configDir, input.cliEnvironment).pipe(
    Effect.mapError((cause) => new ClaudeResetCreditError({ reason: "loginUnreadable", cause })),
  );
  const config = yield* readJson(Config, input.accountConfigPath).pipe(
    Effect.mapError((cause) => new ClaudeResetCreditError({ reason: "accountUnreadable", cause })),
  );
  const organization = config.oauthAccount?.organizationUuid?.trim();
  if (!token || !organization) {
    return yield* new ClaudeResetCreditError({ reason: "signedOut" });
  }
  const client = yield* HttpClient.HttpClient;
  const response = yield* client
    .execute(
      HttpClientRequest.post(
        new URL(
          `/api/organizations/${encodeURIComponent(organization)}/reset_rate_limits`,
          API_BASE,
        ),
      ).pipe(
        withClaudeHeaders(token, input.version),
        HttpClientRequest.bodyJsonUnsafe({
          program: PROGRAM,
          grant_id: input.grantId,
          request_id: input.requestId,
        }),
      ),
    )
    .pipe(
      Effect.timeout("25 seconds"),
      Effect.mapError((cause) => new ClaudeResetCreditError({ reason: "requestFailed", cause })),
    );
  if (response.status === 429) {
    return yield* new ClaudeResetCreditError({ reason: "rateLimited" });
  }
  if (response.status === 401 || response.status === 403) {
    return yield* new ClaudeResetCreditError({ reason: "signedOut" });
  }
  const body = yield* HttpClientResponse.filterStatusOk(response).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(ClaimResponse)),
    Effect.timeout("25 seconds"),
    Effect.mapError((cause) => new ClaudeResetCreditError({ reason: "requestFailed", cause })),
  );
  if (body.result === "cooldown") {
    return yield* new ClaudeResetCreditError({ reason: "coolingDown" });
  }
  // Unknown outcomes retain the request ID so retries address the same claim.
  if (body.result === "unavailable") {
    return yield* new ClaudeResetCreditError({ reason: "unconfirmed" });
  }
  return CLAIM_OUTCOMES[body.result];
});

/**
 * Reads one Claude login's usage on every check. Claude rate limits this read, and banked resets
 * change only when claimed or granted, so a failed read keeps the same account's last read resets
 * (expired grants dropped, still aged as of that read) and has no windows. A claim through
 * `consume` that uses a reset drops them.
 */
export const makeClaudeOauthUsageReader = Effect.fn("makeClaudeOauthUsageReader")(function* (
  configDir: string,
  cliEnvironment: NodeJS.ProcessEnv,
) {
  const lastRead = yield* Ref.make<
    { readonly account: string | undefined; readonly read: ClaudeOauthUsageRead } | undefined
  >(undefined);
  const read = Effect.fn("ClaudeOauthUsageReader.read")(function* (
    version: string,
    account: string | undefined,
  ) {
    const accountKey = account?.toLowerCase();
    const read = yield* fetchClaudeOauthUsage(configDir, version, cliEnvironment);
    if (read) {
      yield* Ref.set(lastRead, { account: accountKey, read });
      return toClaudeOauthUsage(read);
    }
    const last = yield* Ref.get(lastRead);
    if (last === undefined || last.account !== accountKey) return undefined;
    const resetCredits = resetCreditsAt(last.read, yield* DateTime.now);
    if (!resetCredits) return undefined;
    return { windows: undefined, resetCredits } satisfies ClaudeOauthUsage;
  });
  const consume = (
    input: Omit<Parameters<typeof consumeClaudeResetCredit>[0], "configDir" | "cliEnvironment">,
  ) =>
    consumeClaudeResetCredit({ ...input, configDir, cliEnvironment }).pipe(
      Effect.tap((outcome) =>
        outcome === "reset" || outcome === "alreadyRedeemed"
          ? Ref.set(lastRead, undefined)
          : Effect.void,
      ),
    );
  return { read, consume };
});
