// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- a local HTTP stand-in for a limits hub, served from the seed's process.
/**
 * A stand-in CLIProxyAPI hub that answers the two management calls T3's hub reader makes, so the
 * Codex and Grok pools on the phone show made-up limits without a provider account. The real
 * Codex and Grok probes call fixed vendor URLs, which no fixture can redirect.
 */
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import { CODEX_LIMITS, GROK_LIMITS, resetsAt } from "./fixture.ts";

const ACCOUNTS = [
  {
    id: "codex-made-up.json",
    auth_index: "0",
    provider: "codex",
    email: CODEX_LIMITS.email,
    id_token: { plan_type: CODEX_LIMITS.plan, chatgpt_account_id: "made-up-workspace" },
  },
  { id: "xai-made-up.json", auth_index: "1", provider: "xai", email: GROK_LIMITS.email },
];

const MODELS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "codex-made-up.json": ["gpt-5.5"],
  "xai-made-up.json": ["grok-build"],
};

export function hubAnswer(input: {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}): { readonly status: number; readonly json: unknown } {
  const url = new URL(input.path, "http://hub.invalid");
  if (input.method === "GET" && url.pathname === "/v0/management/auth-files") {
    return { status: 200, json: { files: ACCOUNTS } };
  }
  if (input.method === "GET" && url.pathname === "/v0/management/auth-files/models") {
    const models = MODELS[url.searchParams.get("name") ?? ""] ?? [];
    return { status: 200, json: { models: models.map((id) => ({ id })) } };
  }
  if (input.method === "POST" && url.pathname === "/v0/management/api-call") {
    const target = String((input.body as { url?: unknown } | null)?.url ?? "");
    const epoch = (offset: number) => Math.round(resetsAt(offset) / 1000);
    const iso = (offset: number) => new Date(resetsAt(offset)).toISOString();
    const ok = (body: unknown) => ({
      status: 200,
      json: { status_code: 200, body: JSON.stringify(body) },
    });
    if (target.endsWith("/wham/usage")) {
      const window = (
        limit: (typeof CODEX_LIMITS)["session"] | (typeof CODEX_LIMITS)["weekly"],
      ) => ({
        used_percent: limit.usedPercent,
        reset_at: epoch(limit.resetsIn),
        limit_window_seconds: limit.windowMins * 60,
      });
      return ok({
        plan_type: CODEX_LIMITS.plan,
        rate_limit: {
          primary_window: window(CODEX_LIMITS.session),
          secondary_window: window(CODEX_LIMITS.weekly),
        },
      });
    }
    if (target.endsWith("/rate-limit-reset-credits")) {
      return ok({
        credits: Array.from({ length: CODEX_LIMITS.resetCredits }, (_, index) => ({
          id: `made-up-credit-${index + 1}`,
          status: "available",
          reset_type: "codex_rate_limits",
          expires_at: iso(30 * 24 * 60 * 60 * 1000),
        })),
      });
    }
    if (target.includes("grok.com")) {
      return ok({
        config: {
          creditUsagePercent: GROK_LIMITS.usedPercent,
          currentPeriod: {
            type: "USAGE_PERIOD_TYPE_WEEKLY",
            start: iso(-GROK_LIMITS.periodStartedAgo),
            end: iso(GROK_LIMITS.periodEndsIn),
          },
        },
      });
    }
    return { status: 200, json: { status_code: 404, body: "{}" } };
  }
  return { status: 404, json: { error: "not found" } };
}

/** Serves the hub on a free loopback port until `close`. */
export async function startFakeHub() {
  const server = NodeHttp.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
    });
    request.on("end", () => {
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {}
      const answer = hubAnswer({
        method: request.method ?? "GET",
        path: request.url ?? "/",
        body,
      });
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as NodeNet.AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
