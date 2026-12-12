// oxlint-disable effecttsgo/node-builtin-import -- APNs speaks HTTP/2 only, which Effect's fetch client does not reliably negotiate on Node.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp2 from "node:http2";

/** Fork: an APNs token-signing key from the user's own Apple developer team. */
export interface ApnsKey {
  readonly keyId: string;
  readonly teamId: string;
  readonly privateKey: NodeCrypto.KeyObject;
}

export const APNS_ORIGINS = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
} as const;

/** Throws unless `pem` is the P-256 private key Apple hands out as a `.p8` file. */
export function parseApnsPrivateKey(pem: string): NodeCrypto.KeyObject {
  const key = NodeCrypto.createPrivateKey({ key: pem, format: "pem" });
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("The file is not an APNs key: it must be a P-256 private key.");
  }
  return key;
}

const base64Url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** The ES256 provider token APNs takes as `authorization: bearer <token>`. */
function makeApnsProviderToken(key: ApnsKey, issuedAtSeconds: number): string {
  const signingInput = `${base64Url(JSON.stringify({ alg: "ES256", kid: key.keyId }))}.${base64Url(
    JSON.stringify({ iss: key.teamId, iat: issuedAtSeconds }),
  )}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput), {
    key: key.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${base64Url(signature)}`;
}

// Apple refuses tokens older than an hour and throttles keys that mint one per push.
const PROVIDER_TOKEN_LIFETIME_SECONDS = 50 * 60;

export function makeProviderTokenCache() {
  let cached: { readonly key: ApnsKey; readonly issuedAt: number; readonly token: string } | null =
    null;
  return (key: ApnsKey, nowSeconds: number): string => {
    if (
      cached === null ||
      cached.key !== key ||
      nowSeconds - cached.issuedAt >= PROVIDER_TOKEN_LIFETIME_SECONDS
    ) {
      cached = { key, issuedAt: nowSeconds, token: makeApnsProviderToken(key, nowSeconds) };
    }
    return cached.token;
  };
}

export interface ApnsAlert {
  readonly title: string;
  readonly body: string;
  readonly environmentId: string;
  /** The thread a tap opens; null opens the app as it was. */
  readonly threadId: string | null;
}

function threadDeepLink(environmentId: string, threadId: string): string {
  return `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}

const MAX_PAYLOAD_BYTES = 4096;
const MAX_TITLE_LENGTH = 120;

function truncate(text: string, length: number): string {
  const chars = Array.from(text);
  return chars.length <= length ? text : `${chars.slice(0, Math.max(0, length - 1)).join("")}…`;
}

/**
 * The alert payload, cut to APNs' 4 KB. `body` matches upstream's relay: Expo exposes a remote
 * push's `body` key as `notification.request.content.data`, where the phone reads the deep link.
 */
export function apnsAlertPayload(alert: ApnsAlert): Record<string, unknown> {
  const build = (bodyLength: number) => ({
    aps: {
      alert: {
        title: truncate(alert.title, MAX_TITLE_LENGTH),
        body: truncate(alert.body, bodyLength),
      },
      sound: "default",
      "thread-id": `${alert.environmentId}/${alert.threadId ?? "app"}`,
    },
    ...(alert.threadId === null
      ? {}
      : {
          body: {
            environmentId: alert.environmentId,
            threadId: alert.threadId,
            deepLink: threadDeepLink(alert.environmentId, alert.threadId),
          },
        }),
  });
  let bodyLength = Array.from(alert.body).length;
  let payload = build(bodyLength);
  while (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES && bodyLength > 1) {
    bodyLength = Math.floor(bodyLength * 0.8);
    payload = build(bodyLength);
  }
  return payload;
}

export interface ApnsResponse {
  readonly status: number;
  readonly reason: string | null;
}

/** Apple's answers that mean the token will never work again, so the device is dropped. */
export function apnsDeviceGone(response: ApnsResponse): boolean {
  return (
    response.status === 410 ||
    (response.status === 400 &&
      (response.reason === "BadDeviceToken" || response.reason === "DeviceTokenNotForTopic"))
  );
}

const REQUEST_TIMEOUT_MS = 15_000;

/** Posts each alert on one HTTP/2 connection to `origin`, then closes it; a failed post answers 0. */
export async function sendApnsAlerts(input: {
  readonly origin: string;
  readonly providerToken: string;
  readonly requests: ReadonlyArray<{
    readonly topic: string;
    readonly deviceToken: string;
    readonly payload: Record<string, unknown>;
  }>;
}): Promise<ReadonlyArray<ApnsResponse>> {
  const session = NodeHttp2.connect(input.origin);
  const failed = new Promise<never>((_, reject) => {
    session.once("error", reject);
  });
  failed.catch(() => undefined);
  try {
    const settled = await Promise.allSettled(
      input.requests.map((request) =>
        Promise.race([
          failed,
          new Promise<ApnsResponse>((resolve, reject) => {
            const stream = session.request({
              ":method": "POST",
              ":path": `/3/device/${request.deviceToken}`,
              authorization: `bearer ${input.providerToken}`,
              "apns-push-type": "alert",
              "apns-priority": "10",
              "apns-topic": request.topic,
              "content-type": "application/json",
            });
            stream.setTimeout(REQUEST_TIMEOUT_MS, () => {
              stream.close(NodeHttp2.constants.NGHTTP2_CANCEL);
              reject(new Error("APNs did not answer in time."));
            });
            let status = 0;
            let text = "";
            stream.setEncoding("utf8");
            stream.on("response", (headers) => {
              status = Number(headers[":status"] ?? 0);
            });
            stream.on("data", (chunk: string) => {
              text += chunk;
            });
            stream.on("end", () => resolve({ status, reason: apnsReason(text) }));
            stream.on("error", reject);
            stream.end(JSON.stringify(request.payload));
          }),
        ]),
      ),
    );
    return settled.map((result): ApnsResponse =>
      result.status === "fulfilled"
        ? result.value
        : {
            status: 0,
            reason: result.reason instanceof Error ? result.reason.message : "unreachable",
          },
    );
  } finally {
    session.close();
  }
}

function apnsReason(text: string): string | null {
  if (text.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" &&
      parsed !== null &&
      "reason" in parsed &&
      typeof parsed.reason === "string"
      ? parsed.reason
      : null;
  } catch {
    return null;
  }
}
