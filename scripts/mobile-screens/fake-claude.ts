#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers, effecttsgo/global-console -- a stand-in CLI the server spawns, speaking the Agent SDK's stream-json over stdio.
/**
 * A stand-in `claude` that T3's real Claude provider runs, so the phone shows accounts, limits,
 * badges and context with no account. T3_SCREENS_CLAUDE_INSTANCE picks the account. A new
 * session's note and the hold prompt run until stopped.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeReadline from "node:readline";

import {
  AGENT_MODEL,
  AUTO_COMPACT_AT,
  AUTO_COMPACT_WINDOW,
  BOSUN_CONTEXT_TOKENS,
  CLAUDE_ACCOUNTS,
  CONTEXT_WINDOW,
  FIRSTMATE_CONTEXT_TOKENS,
  FIRSTMATE_TALK,
  WORKER_FAIL_PROMPT,
  WORKER_HOLD_PROMPT,
  claudeUsageResponse,
} from "./fixture.ts";

/** From T3's session-rotation note (SESSION_ROTATION_NOTE in the server's ColdClear.ts). */
const SESSION_ROTATION_MARK = "started a new session for this thread";

const VERSION = "2.1.329";
const argv = process.argv.slice(2);
if (argv.includes("--version") || argv.includes("-v")) {
  console.log(`${VERSION} (Claude Code)`);
  process.exit(0);
}

const account =
  CLAUDE_ACCOUNTS.find(
    (candidate) => candidate.instanceId === process.env.T3_SCREENS_CLAUDE_INSTANCE,
  ) ?? CLAUDE_ACCOUNTS[0]!;
const uuid = () => NodeCrypto.randomUUID();
const argValue = (name: string) => {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
};

/** Text generation (`-p --json-schema`): any object of the schema's shape will do. */
function placeholderFor(schema: unknown): unknown {
  const node = (schema ?? {}) as { type?: string; properties?: Record<string, unknown> };
  if (node.type === "object" || node.properties) {
    return Object.fromEntries(
      Object.entries(node.properties ?? {}).map(([key, value]) => [key, placeholderFor(value)]),
    );
  }
  if (node.type === "array") return [];
  if (node.type === "number" || node.type === "integer") return 0;
  if (node.type === "boolean") return false;
  return "Made-up text";
}

if (argv.includes("-p")) {
  let schema: unknown = {};
  try {
    schema = JSON.parse(argValue("--json-schema") ?? "{}");
  } catch {}
  for await (const _chunk of process.stdin) {
    // The prompt is not needed; draining stdin lets the caller finish writing it.
  }
  console.log(
    JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "",
      structured_output: placeholderFor(schema),
      session_id: uuid(),
    }),
  );
  process.exit(0);
}

const sessionId = argValue("--session-id") ?? argValue("--resume") ?? uuid();
let model = argValue("--model") ?? AGENT_MODEL;
const cwd = process.cwd();

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const messageId = () => `msg_${uuid().replaceAll("-", "").slice(0, 24)}`;

/** Usage whose input side totals `contextTokens`, as Claude reports a cached conversation. */
const usageFor = (contextTokens: number) => ({
  input_tokens: 1_800,
  cache_creation_input_tokens: 2_400,
  cache_read_input_tokens: Math.max(0, contextTokens - 4_200 - 900),
  output_tokens: 900,
  service_tier: "standard",
});

const envelope = { parent_tool_use_id: null, session_id: sessionId };

function assistant(content: ReadonlyArray<unknown>, contextTokens: number, id = messageId()) {
  send({
    type: "assistant",
    message: {
      model,
      id,
      type: "message",
      role: "assistant",
      content,
      stop_reason: null,
      stop_sequence: null,
      usage: usageFor(contextTokens),
    },
    ...envelope,
    uuid: uuid(),
  });
}

function streamText(text: string, contextTokens: number) {
  const id = messageId();
  const usage = usageFor(contextTokens);
  send({
    type: "stream_event",
    event: {
      type: "message_start",
      message: { id, type: "message", role: "assistant", model, content: [], usage },
    },
    ...envelope,
    uuid: uuid(),
  });
  send({
    type: "stream_event",
    event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    ...envelope,
    uuid: uuid(),
  });
  send({
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    ...envelope,
    uuid: uuid(),
  });
  send({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
    ...envelope,
    uuid: uuid(),
  });
  assistant([{ type: "text", text }], contextTokens, id);
  send({ type: "stream_event", event: { type: "message_stop" }, ...envelope, uuid: uuid() });
}

function bash(command: string, output: string, contextTokens: number) {
  const id = `toolu_${uuid().replaceAll("-", "").slice(0, 24)}`;
  assistant(
    [{ type: "tool_use", id, name: "Bash", input: { command, description: command } }],
    contextTokens,
  );
  send({
    type: "user",
    message: {
      role: "user",
      content: [{ tool_use_id: id, type: "tool_result", content: output, is_error: false }],
    },
    ...envelope,
    uuid: uuid(),
    timestamp: new Date().toISOString(),
    tool_use_result: { stdout: output, stderr: "", interrupted: false, isImage: false },
  });
}

function result(text: string, contextTokens: number, failed = false) {
  const usage = usageFor(contextTokens);
  send({
    type: "result",
    subtype: failed ? "error_during_execution" : "success",
    is_error: failed,
    duration_ms: 4_000,
    duration_api_ms: 3_500,
    num_turns: 1,
    result: text,
    ...(failed ? {} : { stop_reason: "end_turn" }),
    session_id: sessionId,
    total_cost_usd: 0,
    usage,
    modelUsage: {
      [model]: {
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        cacheReadInputTokens: usage.cache_read_input_tokens,
        cacheCreationInputTokens: usage.cache_creation_input_tokens,
        webSearchRequests: 0,
        costUSD: 0,
        contextWindow: CONTEXT_WINDOW,
      },
    },
    permission_denials: [],
    uuid: uuid(),
  });
}

/** Released by an interrupt, or never: a held turn ends with its process. */
let releaseHold: (() => void) | undefined;

const REPLIES = [
  "Overnight: the reply box fix landed, the usage split is in review, and two workers wait on you.\n\n- **Waiting for you:** the tide-tables import wants to rewrite saved moorings.\n- **Testing:** the reply box overlap, on the iPhone 17 in light and dark.",
  "Sent to a worker. It will take before and after pictures of the reply box at rest, typing, and with the compact control, in both themes.",
  "The split is in review. The Claude rows still lack the pace marker the Codex and Grok cards draw; the worker is adding it back as a thin tick on each bar.",
  "The import compares each mooring by berth number, and three berths were renumbered last week, so it reads them as new. It asks before it overwrites them.",
  "Parked until the API answers in under a second; I will wake it when the latency check passes.",
  "Two screens moved: the workers sheet gained room for two-line titles, and the Limits page now shows three Claude accounts. Nothing else changed.",
  "Done. With four two-line titles the sheet now fits every status line without a scroll.",
  "| Worker | Where |\n| --- | --- |\n| Reply box | Testing on the simulator |\n| Usage split | Waiting for you |\n| Workers sheet | Queued |\n| Context sheet | Finished, unread |",
  "Queued behind the reply box. It starts as soon as that lands.",
  "Only the moorings question. Everything else is moving on its own.",
];

async function playTurn(prompt: string) {
  send({
    type: "system",
    subtype: "init",
    apiKeySource: "none",
    claude_code_version: VERSION,
    cwd,
    tools: ["Bash", "Read", "Edit"],
    mcp_servers: [],
    model,
    permissionMode: "bypassPermissions",
    slash_commands: [],
    output_style: "default",
    skills: [],
    plugins: [],
    agents: [],
    uuid: uuid(),
    session_id: sessionId,
  });
  if (prompt.includes(SESSION_ROTATION_MARK) || prompt.includes(WORKER_HOLD_PROMPT)) {
    bash("vp run mobile:screens list", "16 screens, light and dark", BOSUN_CONTEXT_TOKENS);
    streamText("Running the screen check on the berth booking flow now.", BOSUN_CONTEXT_TOKENS);
    await new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    result("Stopped.", BOSUN_CONTEXT_TOKENS, true);
    return;
  }
  if (prompt.includes(WORKER_FAIL_PROMPT)) {
    bash("vp test run forecast-cache", "1 failed: cache never warmed before 06:00", 30_000);
    result("The forecast cache test failed.", 30_000, true);
    return;
  }
  const talk = FIRSTMATE_TALK.indexOf(prompt.trim());
  const contextTokens =
    talk === -1
      ? 24_000
      : Math.round((FIRSTMATE_CONTEXT_TOKENS * (talk + 1)) / FIRSTMATE_TALK.length);
  const reply = talk === -1 ? "Done. Nothing else changed." : REPLIES[talk % REPLIES.length]!;
  bash(
    "git log --oneline -3",
    "a1b2c3d fix: reply box\nd4e5f6a feat: limits rows\n0a1b2c3 chore: tidy",
    contextTokens,
  );
  bash("vp run check:changed", "format, lint, typecheck and 23 test files passed", contextTokens);
  streamText(reply, contextTokens);
  result(reply, contextTokens);
}

function controlResponse(request: { subtype?: string; model?: string }): unknown {
  switch (request.subtype) {
    case "initialize":
      return {
        commands: [],
        output_style: "default",
        available_output_styles: ["default"],
        models: [],
        account: { email: account.email, subscriptionType: "max", tokenSource: "claude.ai" },
      };
    case "get_usage":
      return claudeUsageResponse(account);
    case "get_context_usage":
      return {
        isAutoCompactEnabled: true,
        maxTokens: AUTO_COMPACT_WINDOW,
        autoCompactThreshold: AUTO_COMPACT_AT,
      };
    case "set_model":
      model = request.model ?? model;
      return {};
    case "mcp_set_servers":
      return { added: [], removed: [], errors: {} };
    case "mcp_status":
      return { mcpServers: [] };
    case "interrupt":
      releaseHold?.();
      return {};
    default:
      return {};
  }
}

let queue = Promise.resolve();
const input = NodeReadline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  if (!line.trim()) return;
  let message: {
    type?: string;
    request_id?: string;
    request?: { subtype?: string };
    message?: { content?: unknown };
  };
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.type === "control_request") {
    let response: unknown;
    try {
      response = {
        subtype: "success",
        request_id: message.request_id,
        response: controlResponse(message.request ?? {}),
      };
    } catch (error) {
      response = { subtype: "error", request_id: message.request_id, error: String(error) };
    }
    send({ type: "control_response", response });
    return;
  }
  if (message.type === "user") {
    const content = message.message?.content;
    const prompt =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.map((part: { text?: string }) => part.text ?? "").join("\n")
          : "";
    queue = queue.then(() => playTurn(prompt)).catch(() => {});
  }
});
input.on("close", () => {
  releaseHold?.();
  void queue.then(() => sleep(10)).then(() => process.exit(0));
});
