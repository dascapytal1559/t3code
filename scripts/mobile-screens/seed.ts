// oxlint-disable effecttsgo/node-builtin-import -- owns a dev server subprocess, a stand-in hub and a scratch home.
/**
 * The shared made-up phone setup (B): a throwaway dev server on its own home whose state is built
 * through the server's own API, so every row is a real event. Claude is a stand-in CLI with three
 * accounts; Codex and Grok limits come from a stand-in hub; workers reply through Replay.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  CommandId,
  ExecutionEnvironmentDescriptor,
  MessageId,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  WsRpcGroup,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import { startFakeHub } from "./fake-hub.ts";
import {
  AGENT_INSTANCE,
  AGENT_MODEL,
  AGENTS,
  BOSUN_QUEUED_MESSAGE,
  BOSUN_TALK,
  BOSUN_WORKERS,
  CLAUDE_ACCOUNTS,
  FIRSTMATE_TALK,
  FIRSTMATE_WORKERS,
  REPLAY_MODELS,
  ROUTING_RULES,
  WORKER_FAIL_PROMPT,
  WORKER_HOLD_PROMPT,
  WORKER_PROJECTS,
  WORKER_PROMPT,
  type Worker,
} from "./fixture.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
const FAKE_CLAUDE = NodePath.join(import.meta.dirname, "fake-claude.ts");
const FAKE_ANTIGRAVITY = NodePath.join(import.meta.dirname, "fake-antigravity.ts");
const REPLAY_INSTANCE = ProviderInstanceId.make("devReplay");
// Every other provider a title or reply could fall back to is off, and Codex and Antigravity only
// fail, so no run reaches a paid model. Mirror of REAL_PROVIDERS in scripts/scenarios/start-app.ts.
const DISABLED_PROVIDERS = ["codex", "cursor", "muse", "pi", "opencode"];
const SETTLED = new Set(["completed", "failed", "interrupted", "cancelled", "rolled_back"]);

export class SeedError extends Schema.TaggedError<SeedError, { readonly brand: unique symbol }>()(
  "SeedError",
  {
    message: Schema.String,
  },
) {}

const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());

/** The server's own CLI on this home; returns stdout. */
function cli(home: string, args: ReadonlyArray<string>) {
  return Effect.try({
    try: () => {
      const result = NodeChildProcess.spawnSync(
        process.execPath,
        ["apps/server/src/bin.ts", ...args, "--base-dir", home],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      if (result.status !== 0) throw new Error(result.stderr || result.stdout);
      return result.stdout;
    },
    catch: (cause) => new SeedError({ message: `bin.ts ${args.join(" ")} failed: ${cause}` }),
  });
}

// Marks a home this tool made, so a mistyped --home can never wipe a real one.
const HOME_MARK = ".t3-screens-home";

/** Empties `home` for a fresh seed: a missing or empty folder, or one this tool made before. */
export function resetScreensHome(home: string) {
  return Effect.try({
    try: () => {
      if (NodeFS.existsSync(home)) {
        const ours =
          NodeFS.statSync(home).isDirectory() &&
          (NodeFS.readdirSync(home).length === 0 ||
            NodeFS.existsSync(NodePath.join(home, HOME_MARK)));
        if (!ours) {
          throw new Error(
            `${home} was not made by mobile:screens (no ${HOME_MARK}); pass a new or empty --home`,
          );
        }
        NodeFS.rmSync(home, { recursive: true, force: true });
      }
      NodeFS.mkdirSync(home, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(home, HOME_MARK), "");
    },
    catch: (cause) =>
      new SeedError({ message: cause instanceof Error ? cause.message : String(cause) }),
  });
}

function writeHome(home: string, hubUrl: string) {
  const bin = NodePath.join(home, "bin");
  NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(home, "os-home"), { recursive: true });
  const workspaces: Record<string, string> = {};
  for (const name of [AGENTS.firstmate.project, AGENTS.bosun.project, ...WORKER_PROJECTS]) {
    const root = NodePath.join(home, "workspace", name);
    NodeFS.mkdirSync(root, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, "README.md"), `# ${name}\n`);
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("-c", "user.name=Screens", "-c", "user.email=screens@example.com", "commit", "-qm", "init");
    workspaces[name] = root;
  }
  const claudeInstances = Object.fromEntries(
    CLAUDE_ACCOUNTS.map((account, index) => {
      const binaryPath = writeFakeCli({
        directory: bin,
        name: `claude-${account.instanceId}`,
        source: `await import(${JSON.stringify(NodeURL.pathToFileURL(FAKE_CLAUDE).href)});`,
        env: { T3_SCREENS_CLAUDE_INSTANCE: account.instanceId },
      });
      // The default account keeps the default home, like a real first account.
      const homePath = index === 0 ? undefined : NodePath.join(home, "claude", account.instanceId);
      if (homePath) NodeFS.mkdirSync(homePath, { recursive: true });
      return [
        account.instanceId,
        {
          driver: "claudeAgent",
          enabled: true,
          usageAccess: "allowed",
          config: { binaryPath, ...(homePath ? { homePath } : {}) },
        },
      ];
    }),
  );
  const noModel = writeFakeCli({
    directory: bin,
    name: "no-model",
    source: 'process.stderr.write("the screens fixture runs no model\\n");\nprocess.exit(1);',
  });
  // Signed in with Google, so Usage reads its limits from the stand-in's `agy usage --json`.
  const antigravityBinary = writeFakeCli({
    directory: bin,
    name: "agy",
    source: `await import(${JSON.stringify(NodeURL.pathToFileURL(FAKE_ANTIGRAVITY).href)});`,
  });
  const antigravityProfile = NodePath.join(
    home,
    "userdata/providers/antigravity",
    NodeCrypto.createHash("sha256").update("antigravity").digest("hex"),
  );
  NodeFS.mkdirSync(NodePath.join(antigravityProfile, "antigravity-acp"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(antigravityProfile, "antigravity-acp/antigravity-oauth-token"),
    "made-up-token",
  );
  const settings = {
    defaultModelSelection: { instanceId: AGENT_INSTANCE, model: AGENT_MODEL },
    providerInstances: {
      ...claudeInstances,
      antigravity: {
        driver: "antigravity",
        enabled: true,
        usageAccess: "allowed",
        config: { binaryPath: antigravityBinary, authMethod: "oauth-personal" },
      },
      ...Object.fromEntries(
        DISABLED_PROVIDERS.map((driver) => [
          driver,
          {
            driver,
            enabled: false,
            ...(driver === "codex" ? { config: { binaryPath: noModel } } : {}),
          },
        ]),
      ),
    },
    usageLimitSources: {
      hub: { kind: "cliproxy", label: "Hub", url: hubUrl, managementKey: "made-up-key" },
    },
    routingRules: ROUTING_RULES,
    // Nothing may move the state after the seed: no idle compaction, no session timeouts, no
    // restart notes, and no OS sleep inhibitor on a shared machine while a turn is held.
    idleCompaction: "off",
    providerSessionIdleTimeoutMinutes: null,
    continueThreadsAfterServerUpdate: false,
    keepAwakeWhileAgentsWork: false,
  };
  NodeFS.writeFileSync(
    NodePath.join(home, "userdata/settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
  return { bin, workspaces };
}

/** The host's environment without anything that points at a real account or a parent T3. */
function cleanEnvironment(home: string, bin: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(CLAUDE|T3|VITE_|ANTHROPIC_)/.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    // A made-up HOME keeps real provider transcripts out of the Usage page.
    HOME: NodePath.join(home, "os-home"),
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    T3CODE_ENVIRONMENT_LABEL: "Screens",
    T3CODE_ENVIRONMENT_MACHINE_KIND: "laptop",
  };
}

/** The environment id, once the server answers. */
const waitForServer = Effect.fn("seed.waitForServer")(function* (origin: string) {
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  for (let attempt = 0; attempt < 240; attempt++) {
    const descriptor = yield* client
      .get(`${origin}/.well-known/t3/environment`)
      .pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor)),
        Effect.option,
      );
    if (Option.isSome(descriptor)) return descriptor.value.environmentId;
    yield* Effect.sleep("500 millis");
  }
  return yield* new SeedError({ message: `The server at ${origin} never answered.` });
});

export interface ScreensServer {
  readonly home: string;
  readonly port: number;
  /** The origin the simulator reaches; the simulator shares this machine's loopback. */
  readonly origin: string;
  readonly environmentId: string;
  readonly threads: {
    readonly firstmate: ThreadId;
    readonly bosun: ThreadId;
    readonly workers: Readonly<Record<string, ThreadId>>;
  };
  /** A one-time pairing link for the app, good for 15 minutes. */
  readonly pairingUrl: Effect.Effect<string, SeedError>;
}

/**
 * Starts the server on `home` (reset first) and builds the fixture; the caller's scope stops the
 * server and the hub.
 */
export const startScreensServer = Effect.fn("seed.start")(function* (input: {
  readonly home: string;
  readonly port: number;
  readonly log?: (line: string) => void;
}) {
  const log = input.log ?? (() => {});
  yield* resetScreensHome(input.home);
  const hub = yield* Effect.acquireRelease(
    Effect.promise(() => startFakeHub()),
    (running) => Effect.promise(() => running.close()),
  );
  const { bin, workspaces } = writeHome(input.home, hub.url);
  const serverLog = NodeFS.openSync(NodePath.join(input.home, "server.log"), "w");
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      NodeChildProcess.spawn(
        process.execPath,
        // Not the dev runner: its server restarts when a package's source changes, and the
        // screen check swaps that source between runs. A dev URL keeps the Replay agent.
        [
          "apps/server/src/bin.ts",
          "serve",
          "--base-dir",
          input.home,
          // The simulator shares this machine's loopback; nothing else needs to reach it.
          "--host",
          "127.0.0.1",
          "--port",
          String(input.port),
          "--dev-url",
          "http://localhost:5733",
          NodePath.join(input.home, "workspace"),
        ],
        {
          cwd: REPO_ROOT,
          env: cleanEnvironment(input.home, bin),
          stdio: ["ignore", serverLog, serverLog],
          // Its own process group, so the release also stops what the server spawned.
          detached: true,
        },
      ),
    ),
    // Waits for the exit, so the next seed never wipes a home this server still writes to.
    (child) => {
      const pid = child.pid;
      if (pid === undefined || child.exitCode !== null || child.signalCode !== null) {
        return Effect.void;
      }
      const signal = (name: NodeJS.Signals) =>
        Effect.sync(() => {
          try {
            process.kill(-pid, name);
          } catch {}
        });
      const exited = Effect.callback<void>((resume) => {
        child.once("exit", () => resume(Effect.void));
      });
      return signal("SIGTERM").pipe(
        Effect.andThen(exited),
        Effect.timeoutOrElse({
          duration: "8 seconds",
          orElse: () => signal("SIGKILL").pipe(Effect.andThen(exited)),
        }),
      );
    },
  );
  const origin = `http://127.0.0.1:${input.port}`;
  const environmentId = yield* waitForServer(origin);
  log(`server up at ${origin}`);

  const token = (yield* cli(input.home, ["auth", "session", "issue", "--token-only"]))
    .split("\n")
    .filter((line) => line.trim())
    .at(-1)
    ?.trim();
  if (!token) return yield* new SeedError({ message: "No session token was issued." });
  const http = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.setHeader(
          ORCHESTRATION_PROTOCOL_HEADER,
          String(ORCHESTRATION_PROTOCOL_VERSION),
        ),
      ),
    ),
    HttpClient.filterStatusOk,
  );
  const mutateProject = (body: Record<string, unknown>) =>
    http.execute(
      HttpClientRequest.post(`${origin}/api/projects/mutate`).pipe(
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    );
  const ticket = yield* http
    .execute(HttpClientRequest.post(`${origin}/api/auth/websocket-ticket`))
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ ticket: Schema.String }))),
    );
  // Built into the caller's scope: `Effect.provide` would close the socket once `make` returns.
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        Socket.layerWebSocket(
          `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket.ticket)}`,
        ),
      ),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(NodeWS.layerWebSocketConstructor),
    ),
  );
  const client = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
  const commandId = Effect.map(uuid, CommandId.make);
  const dispatch = (command: OrchestrationV2Command) =>
    client["orchestration.dispatchCommand"](command);
  const projection = (threadId: ThreadId) =>
    client["orchestration.getThreadProjection"]({ threadId });

  const until = Effect.fn("seed.until")(function* (
    description: string,
    threadId: ThreadId,
    done: (value: OrchestrationV2ThreadProjection) => boolean,
  ) {
    for (let attempt = 0; attempt < 600; attempt++) {
      if (done(yield* projection(threadId))) return;
      yield* Effect.sleep("200 millis");
    }
    return yield* new SeedError({ message: `Thread ${threadId} never reached ${description}.` });
  });
  const settled = (threadId: ThreadId) =>
    until(
      "a settled state",
      threadId,
      (value) => value.runs.length > 0 && value.runs.every((run) => SETTLED.has(run.status)),
    );
  // Crew notes (a worker's request, finish or wake) reach an agent a moment after the worker's
  // change, so an agent counts as idle only once it has stayed idle for a few seconds.
  const quiet = Effect.fn("seed.quiet")(function* (threadId: ThreadId) {
    const idle = (value: OrchestrationV2ThreadProjection) =>
      value.runs.every((run) => SETTLED.has(run.status)) &&
      value.runtimeRequests.every((request) => request.status !== "pending");
    for (let calm = 0, attempt = 0; calm < 25; attempt++) {
      if (attempt > 900) {
        return yield* new SeedError({ message: `Thread ${threadId} never went quiet.` });
      }
      calm = idle(yield* projection(threadId)) ? calm + 1 : 0;
      yield* Effect.sleep("200 millis");
    }
  });
  const hasText = (value: OrchestrationV2ThreadProjection, text: string) =>
    value.messages.some((message) => message.text === text);

  const createProject = Effect.fn("seed.createProject")(function* (
    name: string,
    agentName: string | null,
  ) {
    const projectId = ProjectId.make(yield* uuid);
    yield* mutateProject({
      type: "project.create",
      commandId: yield* uuid,
      projectId,
      title: name,
      workspaceRoot: workspaces[name],
    });
    yield* mutateProject({
      type: "project.update",
      commandId: yield* uuid,
      projectId,
      ...(agentName ? { agentName } : {}),
      idleCompaction: "off",
      clearAfterQuiet: null,
      clearBeforeAutoCompact: false,
    });
    return projectId;
  });

  const createThread = Effect.fn("seed.createThread")(function* (input: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly instanceId: string;
    readonly model: string;
    readonly approvals?: boolean;
    readonly crewOf?: ThreadId;
  }) {
    const threadId = ThreadId.make(yield* uuid);
    yield* dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "server",
      commandId: yield* commandId,
      threadId,
      projectId: input.projectId,
      title: input.title,
      titleRenamed: true,
      modelSelection: { instanceId: ProviderInstanceId.make(input.instanceId), model: input.model },
      runtimeMode: input.approvals ? "approval-required" : "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      ...(input.crewOf ? { crewOf: input.crewOf } : {}),
    });
    return threadId;
  });

  const send = Effect.fn("seed.send")(function* (threadId: ThreadId, text: string) {
    yield* dispatch({
      type: "message.dispatch",
      commandId: yield* commandId,
      threadId,
      messageId: MessageId.make(yield* uuid),
      text,
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "server",
    });
    yield* until(`its message "${text.slice(0, 30)}"`, threadId, (value) => hasText(value, text));
  });

  const visit = Effect.fn("seed.visit")(function* (threadId: ThreadId) {
    yield* dispatch({
      type: "thread.visit",
      commandId: yield* commandId,
      threadId,
      visitedAt: DateTime.formatIso(yield* DateTime.now),
      opened: true,
    });
  });

  const makeAgent = Effect.fn("seed.makeAgent")(function* (
    agent: (typeof AGENTS)[keyof typeof AGENTS],
  ) {
    const projectId = yield* createProject(agent.project, agent.agentName);
    const threadId = yield* createThread({
      projectId,
      title: agent.agentName,
      instanceId: AGENT_INSTANCE,
      model: AGENT_MODEL,
    });
    yield* dispatch({
      type: "thread.metadata.update",
      commandId: yield* commandId,
      threadId,
      coordinator: true,
    });
    // Becoming a coordinator renames a thread "Firstmate"; the second agent keeps its own name.
    yield* dispatch({
      type: "thread.metadata.update",
      commandId: yield* commandId,
      threadId,
      title: agent.agentName,
    });
    yield* dispatch({
      type: "thread.pin",
      commandId: yield* commandId,
      threadId,
      orderKey: agent.orderKey,
    });
    return threadId;
  });

  const workerProjects = Object.fromEntries(
    yield* Effect.forEach(WORKER_PROJECTS, (name) =>
      Effect.map(createProject(name, null), (id) => [name, id] as const),
    ),
  );

  /** Brings one worker to its status; returns its thread id. */
  const makeWorker = Effect.fn("seed.makeWorker")(function* (
    worker: Worker,
    coordinator: ThreadId,
  ) {
    const { kind } = worker.state;
    const onClaude = kind === "held" || kind === "failed";
    const threadId = yield* createThread({
      projectId: workerProjects[worker.project]!,
      title: worker.title,
      instanceId: onClaude ? AGENT_INSTANCE : REPLAY_INSTANCE,
      model: onClaude
        ? AGENT_MODEL
        : kind === "approval"
          ? REPLAY_MODELS.approval
          : kind === "question"
            ? REPLAY_MODELS.question
            : REPLAY_MODELS.reply,
      approvals: kind === "approval",
      crewOf: coordinator,
    });
    const prompt =
      kind === "held" ? WORKER_HOLD_PROMPT : kind === "failed" ? WORKER_FAIL_PROMPT : WORKER_PROMPT;
    // A finish counts as unread only after a visit; every other worker is visited after its run.
    if (kind === "done") yield* visit(threadId);
    yield* send(threadId, prompt);
    switch (kind) {
      case "held":
        yield* until(
          "a held turn",
          threadId,
          (value) =>
            value.runs.some((run) => run.status === "running") &&
            value.messages.some((message) => message.text.startsWith("Running the screen check")),
        );
        return threadId;
      case "approval":
        yield* until("a pending request", threadId, (value) =>
          value.runtimeRequests.some((request) => request.status === "pending"),
        );
        return threadId;
      case "done":
      case "failed":
        yield* settled(threadId);
        return threadId;
      default:
        yield* settled(threadId);
        yield* visit(threadId);
    }
    if (worker.state.kind === "label") {
      yield* dispatch({
        type: "thread.metadata.update",
        commandId: yield* commandId,
        threadId,
        statusLabel: worker.state.label,
      });
    }
    if (kind === "woke") {
      yield* dispatch({
        type: "thread.snooze",
        commandId: yield* commandId,
        threadId,
        snoozedUntil: DateTime.formatIso(DateTime.add(yield* DateTime.now, { seconds: 2 })),
      });
      yield* Effect.sleep("3 seconds");
    }
    return threadId;
  });

  const firstmate = yield* makeAgent(AGENTS.firstmate);
  const bosun = yield* makeAgent(AGENTS.bosun);
  // Workers come first, so the note the woke worker's snooze sends Bosun, as a captain's snooze
  // does, sits above the talk: its thread id and wake time differ in every seed.
  log("agents made; making Firstmate's 4 workers and Bosun's 12");
  const workers: Record<string, ThreadId> = {};
  for (const worker of FIRSTMATE_WORKERS)
    workers[worker.key] = yield* makeWorker(worker, firstmate);
  for (const worker of BOSUN_WORKERS) workers[worker.key] = yield* makeWorker(worker, bosun);
  yield* quiet(firstmate);
  yield* quiet(bosun);

  log("building Firstmate's long thread");
  for (const text of FIRSTMATE_TALK) {
    yield* send(firstmate, text);
    yield* settled(firstmate);
  }
  yield* visit(firstmate);
  for (const text of BOSUN_TALK) {
    yield* send(bosun, text);
    yield* settled(bosun);
  }
  yield* quiet(bosun);
  yield* visit(bosun);

  log("rotating Bosun's session while a turn runs, with a message queued behind it");
  yield* dispatch({ type: "thread.session.rotate", commandId: yield* commandId, threadId: bosun });
  yield* until(
    "its new session's held turn",
    bosun,
    (value) =>
      value.runs.some((run) => run.status === "running") &&
      value.messages.some((message) => message.text.startsWith("Running the screen check")),
  );
  yield* send(bosun, BOSUN_QUEUED_MESSAGE);
  yield* until("a queued run", bosun, (value) => value.runs.some((run) => run.status === "queued"));
  log("fixture ready");

  const pairingUrl = cli(input.home, [
    "auth",
    "pairing",
    "create",
    "--base-url",
    origin,
    "--ttl",
    "15m",
    "--label",
    "Screens simulator",
  ]).pipe(
    Effect.flatMap((stdout) => {
      const url = /Pair URL:\s*(\S+)/.exec(stdout)?.[1];
      return url
        ? Effect.succeed(url)
        : Effect.fail(new SeedError({ message: `No pairing link in: ${stdout}` }));
    }),
  );

  return {
    home: input.home,
    port: input.port,
    origin,
    environmentId,
    threads: { firstmate, bosun, workers },
    pairingUrl,
  } satisfies ScreensServer;
});
