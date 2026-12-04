import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CALM_HOST_PRESSURE,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  MessageId,
  type Project,
  ProjectId,
  ProviderInstanceId,
  RunId,
  SecretRef,
  type ServerSettingsPatch,
  ThreadId,
  UsageDay,
  UsageReadError,
  type OrchestrationV2ThreadShell,
  type UsageOriginReason,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../../policy/ManagedPolicy.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as HostResources from "../../../resourceTelemetry/HostResources.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Projects from "../../../project/ProjectService.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as Settings from "../../../serverSettings.ts";
import * as UsageClaims from "../../../usage/UsageClaims.ts";
import * as UsageLabels from "../../../usage/UsageLabels.ts";
import * as UsageOrigins from "../../../usage/UsageOrigins.ts";
import * as UsageService from "../../../usage/UsageService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as EnvironmentHandlers from "./handlers.ts";
import { EnvironmentToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:preferences");
const threadId = ThreadId.make("thread:preferences");
const wakeRun = RunId.make("run:wake");
const phoneTask = ThreadId.make("thread:phone-task");
const lostTask = ThreadId.make("thread:lost-task");
const decodeUsageDay = Schema.decodeSync(UsageDay);

const layerHostResources = Layer.mock(HostResources.HostResources)({
  read: Effect.succeed({
    sampledAt: 0,
    cpuUtilization: 0.934,
    cpuCount: 16,
    availableMemoryBytes: 3.26e9,
    totalMemoryBytes: 64e9,
    diskFreeBytes: 812e9,
    diskTotalBytes: 2e12,
  }),
  readPressure: Effect.succeed({ ...CALM_HOST_PRESSURE, memory: "severe", cpu: "elevated" }),
});

const layerServerEnvironment = Layer.mock(Environment.ServerEnvironment)({
  getDescriptor: Effect.succeed({
    environmentId,
    label: "Test",
    platform: { os: "linux", arch: "x64" },
    serverVersion: "0.0.0",
    capabilities: { repositoryIdentity: false },
  }),
});

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("Bridge tools", (it) => {
  // A server's settings over one T3 home; building it again is a restart.
  const layerSettings = Settings.layer.pipe(
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ManagedPolicy.layerTest()),
  );
  const layerHome = Layer.mergeAll(
    Layer.fresh(SqlitePersistence.layerMemory),
    Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "t3-objectives-test-" })),
  );
  const firstMate: McpInvocationContext.McpInvocationContext["Service"] = {
    environmentId,
    requestNamespace: "client:firstmate",
    thread: undefined,
    client: { sessionId: "firstmate", label: "FirstMate", access: "full-access" },
    capabilities: new Set(["orchestration" as const]),
    issuedAt: 0,
  };
  const layerToolsAs = (caller: McpInvocationContext.McpInvocationContext["Service"]) =>
    McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          ThreadCommandExecutor.layer,
          layerServerEnvironment,
          layerHostResources,
          Layer.mock(Orchestrator.OrchestratorV2)({}),
          Layer.mock(ThreadManagement.ThreadManagementService)({}),
          Layer.mock(Projects.ProjectService)({}),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.succeed(McpInvocationContext.McpInvocationContext, caller),
        ),
      ),
    );
  const layerTools = layerToolsAs(firstMate);
  const setBridge = (
    tool: "t3_objectives_set" | "t3_routing_set",
    params: { markdown: string | null },
  ) =>
    Effect.gen(function* () {
      const toolkit = yield* EnvironmentToolkit;
      const results = yield* toolkit.handle(tool, params).pipe(Stream.unwrap, Stream.runCollect);
      return results.at(-1)?.result;
    });
  const saved = (field: "objectives" | "modelRouting") =>
    Settings.ServerSettingsService.pipe(
      Effect.flatMap((settings) => settings.getSettings),
      Effect.map((settings) => settings[field]),
      Effect.provide(Layer.fresh(layerSettings)),
    );

  it.effect.each([
    ["t3_objectives_set", "objectives", "- **Ship** the Bridge.", "- **Rest** on Sundays."],
    [
      "t3_routing_set",
      "modelRouting",
      "| When | Model |\n| --- | --- |\n| Review | opus |",
      "| When | Model |\n| --- | --- |\n| Docs | haiku |",
    ],
  ] as const)(
    "%s sets, replaces and clears it, saved across a restart and sent to clients",
    ([tool, field, firstMarkdown, secondMarkdown]) =>
      Effect.gen(function* () {
        const first = { markdown: firstMarkdown };
        const second = { markdown: secondMarkdown };
        // Older FirstMate builds still send objectives' retired `lastReviewed`; it must not fail.
        const staleCall = { ...first, lastReviewed: "2026-11-05" };
        yield* Effect.gen(function* () {
          const settings = yield* Settings.ServerSettingsService;
          const changes = yield* settings.subscribeChanges;
          expect(yield* setBridge(tool, staleCall)).toEqual({ [field]: first });
          // The settings stream is what every connected client's Bridge listens to.
          expect(Option.getOrThrow(yield* Stream.runHead(changes))[field]).toEqual(first);
          expect(yield* setBridge(tool, second)).toEqual({ [field]: second });
        }).pipe(Effect.provide(layerTools.pipe(Layer.provideMerge(Layer.fresh(layerSettings)))));
        expect(yield* saved(field)).toEqual(second);

        const cleared = yield* setBridge(tool, { markdown: null }).pipe(
          Effect.provide(layerTools.pipe(Layer.provideMerge(Layer.fresh(layerSettings)))),
        );
        expect(cleared).toEqual({ [field]: null });
        expect(yield* saved(field)).toBeNull();
      }).pipe(Effect.provide(layerHome)),
  );

  it.effect("t3_routing_set refuses read-only clients and other environments' credentials", () =>
    Effect.gen(function* () {
      const table = { markdown: "| When | Model |\n| --- | --- |\n| Review | opus |" };
      const readOnly = {
        ...firstMate,
        client: { sessionId: "firstmate", label: "FirstMate", access: "read-only" as const },
      };
      const elsewhere = { ...firstMate, environmentId: EnvironmentId.make("environment:other") };
      for (const caller of [readOnly, elsewhere]) {
        const result = yield* setBridge("t3_routing_set", table).pipe(
          Effect.provide(layerToolsAs(caller)),
        );
        expect(result).toMatchObject({ code: "capability_denied" });
      }
      expect(yield* saved("modelRouting")).toBeNull();
    }).pipe(Effect.provide(layerSettings.pipe(Layer.provideMerge(layerHome)))),
  );
});

const projectId = ProjectId.make("project:preferences");

const layerEnvironment = (overrides: {
  readonly getThreadShell: ThreadManagement.ThreadManagementService["Service"]["getThreadShell"];
  readonly updateSettings?: Settings.ServerSettingsService["Service"]["updateSettings"];
  readonly updateProjectMcpServer?: Settings.ServerSettingsService["Service"]["updateProjectMcpServer"];
  readonly consumeSecret?: SecretRequests.SecretRequests["Service"]["consume"];
  readonly settings?: typeof DEFAULT_SERVER_SETTINGS;
}) =>
  Layer.mergeAll(
    ThreadCommandExecutor.layer,
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId,
      requestNamespace: "provider:preferences",
      thread: {
        threadId,
        providerSessionId: "provider:preferences",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      capabilities: new Set(["orchestration" as const]),
      issuedAt: 0,
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: overrides.getThreadShell,
    }),
    Layer.mock(Orchestrator.OrchestratorV2)({}),
    layerServerEnvironment,
    Layer.mock(Settings.ServerSettingsService)({
      getSettings: Effect.succeed(overrides.settings ?? DEFAULT_SERVER_SETTINGS),
      ...(overrides.updateSettings === undefined
        ? {}
        : { updateSettings: overrides.updateSettings }),
      ...(overrides.updateProjectMcpServer === undefined
        ? {}
        : { updateProjectMcpServer: overrides.updateProjectMcpServer }),
    }),
    layerHostResources,
    Layer.mock(Projects.ProjectService)({
      getById: (id) =>
        id === projectId
          ? Effect.succeedSome({ id: projectId } as unknown as Project)
          : Effect.succeedNone,
    }),
    Layer.mock(SecretRequests.SecretRequests)(
      overrides.consumeSecret === undefined ? {} : { consume: overrides.consumeSecret },
    ),
  );

it.effect("refuses a preferences update when the caller's turn ends while it waits", () =>
  Effect.gen(function* () {
    const caller = yield* Ref.make<OrchestrationV2ThreadShell>(liveThreadShell(threadId));
    const updates = yield* Ref.make(0);
    const checked = yield* Deferred.make<void>();
    const layerDependencies = layerEnvironment({
      getThreadShell: () =>
        Ref.get(caller).pipe(Effect.tap(() => Deferred.succeed(checked, undefined))),
      updateSettings: () =>
        Ref.update(updates, (count) => count + 1).pipe(Effect.as(DEFAULT_SERVER_SETTINGS)),
    });
    yield* Effect.gen(function* () {
      const toolkit = yield* EnvironmentToolkit;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const holder = yield* executor
        .withLock(
          threadId,
          Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(held);
      const update = yield* toolkit
        .handle("t3_environment_preferences_update", { newWorktreesStartFromOrigin: true })
        .pipe(Stream.unwrap, Stream.runCollect, Effect.forkChild);
      yield* Deferred.await(checked);
      yield* Ref.update(caller, (shell) => ({ ...shell, activeRunId: null }));
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(holder);
      const result = yield* Fiber.join(update);
      expect(result.at(-1)?.result).toMatchObject({ code: "parent_not_active" });
      expect(yield* Ref.get(updates)).toBe(0);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
          Layer.provideMerge(layerDependencies),
        ),
      ),
    );
  }),
);

it.effect(
  "t3_usage_reasons reads the window in the asked zone, totals what counts by default, and fails loudly",
  () =>
    Effect.gen(function* () {
      const windows: unknown[] = [];
      const row = (reason: UsageOriginReason, tokens: number, byDefault: boolean) => ({
        origin: "computer" as const,
        reason,
        byDefault,
        provider: "claude" as const,
        tokens,
        costUsd: 0,
        records: 1,
      });
      const layerUsage = Layer.mock(UsageService.UsageService)({
        readOriginReasons: (window) =>
          window.untilDay === "2026-01-01"
            ? Effect.fail(
                new UsageReadError({
                  reason: "scanFailed",
                  detail: "Could not read the origins of T3 prompts.",
                }),
              )
            : Effect.sync(() => {
                windows.push(window);
                return [row("upkeep", 10, false), row("unregisteredSession", 30, true)];
              }),
      });
      const reasons = ({
        untilDay,
        ...params
      }: {
        readonly days?: number;
        readonly untilDay?: string;
        readonly timeZone?: string;
      }) =>
        Effect.gen(function* () {
          const toolkit = yield* EnvironmentToolkit;
          const window =
            untilDay === undefined ? params : { ...params, untilDay: decodeUsageDay(untilDay) };
          return yield* toolkit.handle("t3_usage_reasons", window).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((results) => results.at(-1)?.result),
          );
        }).pipe(Effect.provide(layerUsage));

      expect(
        yield* reasons({ days: 3, untilDay: "2026-11-16", timeZone: "Australia/Sydney" }),
      ).toEqual({
        sinceDay: "2026-11-14",
        untilDay: "2026-11-16",
        timeZone: "Australia/Sydney",
        tokens: 40,
        byDefaultTokens: 30,
        rows: [row("unregisteredSession", 30, true), row("upkeep", 10, false)],
      });
      // Today is the zone's own date: already the 17th in Auckland.
      yield* TestClock.setTime(Date.parse("2026-11-16T12:00:00Z"));
      yield* reasons({ timeZone: "Pacific/Auckland" });
      expect(windows.at(-1)).toEqual({
        sinceDay: "2026-11-11",
        untilDay: "2026-11-17",
        timeZone: "Pacific/Auckland",
      });
      expect(yield* reasons({ timeZone: "Mars/Olympus" })).toMatchObject({
        code: "invalid_request",
      });
      // A watchdog must not read an unreadable window as zero.
      expect(yield* reasons({ untilDay: "2026-01-01", timeZone: "UTC" })).toMatchObject({
        code: "orchestration_error",
        message: expect.stringContaining("Could not read the origins"),
      });
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              ThreadCommandExecutor.layer,
              layerServerEnvironment,
              layerHostResources,
              Layer.mock(Orchestrator.OrchestratorV2)({}),
              Layer.mock(ThreadManagement.ThreadManagementService)({}),
              Layer.mock(Settings.ServerSettingsService)({}),
              Layer.succeed(McpInvocationContext.McpInvocationContext, {
                environmentId,
                requestNamespace: "client:firstmate",
                thread: undefined,
                client: { sessionId: "firstmate", label: "FirstMate", access: "full-access" },
                capabilities: new Set(["orchestration" as const]),
                issuedAt: 0,
              }),
            ),
          ),
          Layer.provideMerge(Layer.merge(SqlitePersistence.layerMemory, NodeServices.layer)),
        ),
      ),
    ),
);

it.effect(
  "t3_usage_claim takes exactly one target and one real cause or device, and removes a claim",
  () => {
    const renamedRuns: string[] = [];
    return Effect.gen(function* () {
      const claims = yield* UsageClaims.UsageClaims;
      const toolkit = yield* EnvironmentToolkit;
      const claim = (params: {
        readonly sessionId?: string;
        readonly from?: string;
        readonly directory?: string;
        readonly threadId?: ThreadId;
        readonly runId?: RunId;
        readonly causedBy?: { readonly threadId: ThreadId; readonly messageId: MessageId } | null;
        readonly fromThread?: { readonly threadId: ThreadId };
        readonly device?: "phone" | "computer";
        readonly process?: "incident";
        readonly typedIn?: { readonly userAgent: string };
        readonly ifUnclaimed?: boolean;
      }) =>
        toolkit.handle("t3_usage_claim", params).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((results) => results.at(-1)?.result),
        );
      const iPhone = {
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      };
      const madeUp = {
        threadId: ThreadId.make("thread:made-up"),
        messageId: MessageId.make("message:made-up"),
      };

      for (const [params, refusal] of [
        [{ causedBy: madeUp }, "exactly one"],
        [{ sessionId: "pipeline", directory: "/runs/one", causedBy: madeUp }, "exactly one"],
        [{ directory: "runs/one", causedBy: madeUp }, "absolute"],
        [{ sessionId: "pipeline", causedBy: madeUp }, "causedBy"],
        [{ sessionId: "pipeline" }, "exactly one of causedBy, fromThread, device, process or"],
        [{ threadId, runId: wakeRun, device: "phone", typedIn: iPhone }, "exactly one of"],
        [{ sessionId: "pipeline", typedIn: iPhone }, "typedIn goes only with a turn"],
        [{ threadId, runId: wakeRun, typedIn: { userAgent: "curl/8.7.1" } }, "neither a phone"],
        [{ sessionId: "pipeline", device: "computer", process: "incident" }, "exactly one of"],
        [{ sessionId: "pipeline", fromThread: { threadId: madeUp.threadId } }, "was not found"],
        [{ sessionId: "pipeline", fromThread: { threadId: lostTask } }, "counts to no device"],
        [{ sessionId: "pipeline", causedBy: madeUp, device: "phone" }, "exactly one of causedBy"],
        [{ runId: wakeRun, device: "computer" }, "threadId goes with runId"],
        [{ sessionId: "pipeline", threadId, device: "computer" }, "threadId goes with runId"],
        [{ threadId, runId: RunId.make("run:elsewhere"), device: "computer" }, "not a run of"],
        [{ sessionId: "pipeline", from: "after lunch", device: "computer" }, "ISO 8601"],
        [{ directory: "/runs/one", from: "2026-11-16T00:00:00Z", device: "computer" }, "from goes"],
        [{ threadId, runId: wakeRun, causedBy: null, ifUnclaimed: true }, "not a removal"],
      ] as const) {
        expect(yield* claim(params)).toMatchObject({
          code: "invalid_request",
          message: expect.stringContaining(refusal),
        });
      }
      // An agent in a thread never speaks for a person typing elsewhere.
      expect(
        yield* claim({ threadId, runId: wakeRun, typedIn: iPhone }).pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            environmentId,
            requestNamespace: "thread:phone-task",
            thread: {
              threadId: phoneTask,
              providerSessionId: "phone-task-session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
            client: undefined,
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 0,
          }),
        ),
      ).toMatchObject({
        code: "invalid_request",
        message: expect.stringContaining("only a script outside threads"),
      });
      expect(yield* claims.read).toEqual([]);

      // A turn with no cause, claimed straight to a device (a voice journal's wake); a later
      // drain's claim, made only if unclaimed, keeps it.
      const journal = { threadId, runId: wakeRun, causedBy: null, device: "phone" } as const;
      expect(
        yield* claim({ threadId, runId: wakeRun, device: "phone", ifUnclaimed: true }),
      ).toEqual(journal);
      expect(
        yield* claim({ threadId, runId: wakeRun, device: "computer", ifUnclaimed: true }),
      ).toEqual({ ...journal, kept: true });
      expect(yield* claims.read).toEqual([
        { kind: "run", target: wakeRun, causeMessageId: null, device: "phone" },
      ]);
      yield* claim({ threadId, runId: wakeRun, causedBy: null });

      // The drain names the task: its own turn running now counts where the task's work counts,
      // bound by value.
      expect(yield* claim({ threadId, fromThread: { threadId: phoneTask } })).toEqual({
        threadId,
        runId: wakeRun,
        causedBy: null,
        device: "phone",
        reason: "inherited",
      });
      expect(yield* claim({ threadId: lostTask, device: "computer" })).toMatchObject({
        code: "invalid_request",
        message: expect.stringContaining("no turn running now"),
      });
      expect(yield* claims.read).toEqual([
        {
          kind: "run",
          target: wakeRun,
          causeMessageId: null,
          device: "phone",
          bound: { basis: "stamp", reason: "inherited", boundAt: "1970-01-01T00:00:00.000Z" },
        },
      ]);
      yield* claim({ threadId, runId: wakeRun, causedBy: null });

      // A wake for a note typed on a review board counts to the device of the browser it was
      // typed in.
      expect(yield* claim({ threadId, runId: wakeRun, typedIn: iPhone })).toEqual({
        threadId,
        runId: wakeRun,
        causedBy: null,
        device: "phone",
        reason: "inherited",
      });
      expect(
        yield* claim({
          threadId,
          runId: wakeRun,
          typedIn: {
            userAgent:
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          },
        }),
      ).toMatchObject({ device: "computer", reason: "inherited" });
      expect(yield* claims.read).toEqual([
        {
          kind: "run",
          target: wakeRun,
          causeMessageId: null,
          device: "computer",
          bound: { basis: "board", reason: "inherited" },
        },
      ]);
      yield* claim({ threadId, runId: wakeRun, causedBy: null });

      // An alert's wake, declared incident response: the computer, counted as incident work.
      expect(yield* claim({ threadId, runId: wakeRun, process: "incident" })).toEqual({
        threadId,
        runId: wakeRun,
        causedBy: null,
        device: "computer",
        reason: "incident",
      });
      expect(yield* claims.read).toEqual([
        {
          kind: "run",
          target: wakeRun,
          causeMessageId: null,
          device: "computer",
          bound: { basis: "claim", reason: "incident" },
        },
      ]);
      yield* claim({ threadId, runId: wakeRun, causedBy: null });
      // Every change to the running turn's claim rewrites its born labels, removals too; a kept
      // claim changes nothing.
      expect(renamedRuns).toEqual(Array.from({ length: 9 }, () => wakeRun));

      const prompt = { threadId, messageId: MessageId.make("message:prompt") };
      yield* claims.claim({
        target: { kind: "session", sessionId: "pipeline" },
        value: { causedBy: prompt },
      });
      expect(
        yield* claim({ sessionId: "pipeline", device: "computer", ifUnclaimed: true }),
      ).toEqual({ sessionId: "pipeline", causedBy: prompt, device: null, kept: true });
      // A kept claim needs no value, so a task that counts to no device does not refuse it.
      expect(
        yield* claim({
          sessionId: "pipeline",
          fromThread: { threadId: lostTask },
          ifUnclaimed: true,
        }),
      ).toEqual({ sessionId: "pipeline", causedBy: prompt, device: null, kept: true });
      expect(yield* claim({ sessionId: "pipeline", causedBy: null })).toEqual({
        sessionId: "pipeline",
        causedBy: null,
        device: null,
      });
      expect(yield* claims.read).toEqual([]);

      // A session resumed for other work, claimed from that work's start.
      expect(
        yield* claim({ sessionId: "engine", from: "2026-11-16T12:00:00+11:00", device: "phone" }),
      ).toEqual({
        sessionId: "engine",
        from: "2026-11-16T01:00:00.000Z",
        causedBy: null,
        device: "phone",
      });
      expect(yield* claims.read).toEqual([
        {
          kind: "session",
          target: "engine",
          fromMs: Date.parse("2026-11-16T01:00:00Z"),
          causeMessageId: null,
          device: "phone",
        },
      ]);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              ThreadCommandExecutor.layer,
              layerServerEnvironment,
              layerHostResources,
              Layer.mock(Orchestrator.OrchestratorV2)({}),
              Layer.mock(ThreadManagement.ThreadManagementService)({
                getThreadShell: (id) =>
                  Effect.succeed(id === phoneTask || id === lostTask ? liveThreadShell(id) : null),
                getThreadRecords: (_threadId, _fields, filter) =>
                  Effect.succeed({
                    runs: (filter?.runIds ?? []).flatMap((id) => (id === wakeRun ? [{ id }] : [])),
                  } as never),
              }),
              Layer.mock(Settings.ServerSettingsService)({}),
              Layer.mock(UsageLabels.UsageLabels)({
                named: (runId) =>
                  Effect.sync(() => {
                    renamedRuns.push(runId);
                    return "written" as const;
                  }),
              }),
              Layer.succeed(McpInvocationContext.McpInvocationContext, {
                environmentId,
                requestNamespace: "client:firstmate",
                thread: undefined,
                client: { sessionId: "firstmate", label: "FirstMate", access: "full-access" },
                capabilities: new Set(["orchestration" as const]),
                issuedAt: 0,
              }),
            ),
          ),
          Layer.provideMerge(UsageClaims.layer),
          Layer.provideMerge(
            Layer.mock(UsageOrigins.UsageOrigins)({
              originAt: (id) =>
                Effect.succeed({
                  key:
                    id === phoneTask
                      ? { origin: "phone", basis: "stamp", reason: "typed" }
                      : { origin: "unknown", basis: "default", reason: "noCause" },
                  reroots: false,
                  runId: id === threadId ? wakeRun : null,
                  atMs: 0,
                }),
            }),
          ),
          Layer.provideMerge(Layer.merge(SqlitePersistence.layerMemory, NodeServices.layer)),
        ),
      ),
    );
  },
);

it.effect("t3_restart_request counts its note where the calling thread's turn counts", () =>
  Effect.gen(function* () {
    const requests: Array<Parameters<Orchestrator.OrchestratorV2["Service"]["requestRestart"]>[0]> =
      [];
    const key = { origin: "phone", basis: "stamp", reason: "inherited" } as const;
    const layerDependencies = Layer.mergeAll(
      ThreadCommandExecutor.layer,
      layerServerEnvironment,
      layerHostResources,
      Layer.mock(Orchestrator.OrchestratorV2)({
        requestRestart: (request) =>
          Effect.sync(() => {
            requests.push(request);
            return { ...request, requestedAt: "1970-01-01T00:00:00.000Z" };
          }),
        restartStatus: Effect.succeed({
          pending: true,
          reason: "install build",
          requestedAt: "1970-01-01T00:00:00.000Z",
          activeTurns: 1,
          drained: false,
          serverStartedAt: "1970-01-01T00:00:00.000Z",
        }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(phoneTask)),
      }),
      Layer.mock(Settings.ServerSettingsService)({}),
      Layer.mock(UsageOrigins.UsageOrigins)({
        originAt: (_thread, atMs) => Effect.succeed({ key, reroots: false, runId: null, atMs }),
      }),
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId,
        requestNamespace: "provider:worker",
        thread: {
          threadId: phoneTask,
          providerSessionId: "provider:worker",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
    );
    yield* Effect.gen(function* () {
      const toolkit = yield* EnvironmentToolkit;
      yield* toolkit
        .handle("t3_restart_request", { reason: "install build" })
        .pipe(Stream.unwrap, Stream.runDrain);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
          Layer.provideMerge(layerDependencies),
        ),
      ),
    );
    expect(requests.map((request) => request.usageOrigin)).toEqual([
      UsageOrigins.storedOrigin(key, 0),
    ]);
  }),
);

it.effect("t3_environment_read tells agents how loaded the machine is", () =>
  Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const result = yield* toolkit
      .handle("t3_environment_read", {})
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(result.at(-1)?.result).toMatchObject({
      machine: {
        pressure: { memory: "severe", cpu: "elevated", io: "none", disk: "none" },
        cpuCount: 16,
        cpuUsedPercent: 93,
        memoryAvailableGb: 3.3,
        memoryTotalGb: 64,
        diskFreeGb: 812,
      },
    });
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
        Layer.provideMerge(
          layerEnvironment({ getThreadShell: () => Effect.succeed(liveThreadShell(threadId)) }),
        ),
      ),
    ),
  ),
);

it("keeps agent feedback out of the preferences agents read and write", () => {
  expect(
    EnvironmentHandlers.preferences({
      ...DEFAULT_SERVER_SETTINGS,
      agentFeedback: { mode: "auto" },
    }),
  ).not.toHaveProperty("agentFeedback");
  expect(
    Object.keys(EnvironmentToolkit.tools.t3_environment_preferences_update.parametersSchema.fields),
  ).not.toContain("agentFeedback");
});

it.effect("t3_mcp_server_update saves a secretRef as a secret and never shows it back", () => {
  const ref = SecretRef.make("secret-ref:linear");
  const clientRef = SecretRef.make("secret-ref:linear-client");
  let saved: ServerSettingsPatch | undefined;
  return Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const result = yield* toolkit
      .handle("t3_mcp_server_update", {
        name: "linear",
        server: {
          url: "https://mcp.linear.app/mcp",
          headers: {
            Authorization: { secretRef: ref, prefix: "Bearer " },
            "X-Team": "${LINEAR_TEAM}",
          },
          oauth: { clientId: "lin-client", clientSecret: { secretRef: clientRef } },
        },
      })
      .pipe(Stream.unwrap, Stream.runCollect);

    expect(saved?.mcpServers?.linear?.transport).toEqual({
      type: "http",
      url: "https://mcp.linear.app/mcp",
      headers: [
        { name: "Authorization", value: "Bearer lin-secret", sensitive: true },
        { name: "X-Team", value: "${LINEAR_TEAM}", sensitive: false },
      ],
      oauth: { clientId: "lin-client", clientSecret: { value: "client-secret", sensitive: true } },
    });
    expect(result.at(-1)?.result).toEqual({
      servers: {
        linear: {
          enabled: true,
          url: "https://mcp.linear.app/mcp",
          headers: { Authorization: { stored: true }, "X-Team": "${LINEAR_TEAM}" },
          oauth: { clientId: "lin-client", clientSecret: { stored: true } },
        },
      },
    });
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
        Layer.provideMerge(
          layerEnvironment({
            getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
            consumeSecret: (input) =>
              input.ref === ref
                ? Effect.succeed("lin-secret")
                : input.ref === clientRef
                  ? Effect.succeed("client-secret")
                  : Effect.die("unexpected secretRef"),
            updateSettings: (patch) =>
              Effect.sync(() => {
                saved = patch;
                return {
                  ...DEFAULT_SERVER_SETTINGS,
                  mcpServers: { linear: patch.mcpServers!.linear! },
                };
              }),
          }),
        ),
      ),
    ),
  );
});

it.effect("t3_mcp_server_update refuses to keep a secret across a change of transport", () =>
  Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const result = yield* toolkit
      .handle("t3_mcp_server_update", {
        name: "linear",
        server: { command: "linear-mcp", env: { Authorization: { stored: true } } },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(result.at(-1)?.result).toMatchObject({ code: "invalid_request" });
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
        Layer.provideMerge(
          layerEnvironment({
            getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
            settings: {
              ...DEFAULT_SERVER_SETTINGS,
              mcpServers: {
                linear: {
                  enabled: true,
                  transport: {
                    type: "http",
                    url: "https://mcp.linear.app/mcp",
                    headers: [
                      { name: "Authorization", value: "Bearer lin-secret", sensitive: true },
                    ],
                  },
                },
              },
            },
            updateSettings: () => Effect.die("must not save"),
          }),
        ),
      ),
    ),
  ),
);

it.effect("t3_mcp_server_update with projectId switches the environment's server there", () => {
  const linear = {
    enabled: true,
    transport: {
      type: "http" as const,
      url: "https://mcp.linear.app/mcp",
      headers: [{ name: "Authorization", value: "Bearer lin-secret", sensitive: true }],
    },
  };
  let saved: unknown;
  return Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const result = yield* toolkit
      .handle("t3_mcp_server_update", { projectId, name: "docs", server: { enabled: false } })
      .pipe(Stream.unwrap, Stream.runCollect);

    expect(saved).toEqual([projectId, "docs", { enabled: false }]);
    expect(result.at(-1)?.result).toEqual({
      servers: {
        linear: {
          enabled: true,
          url: "https://mcp.linear.app/mcp",
          headers: { Authorization: { stored: true } },
        },
        docs: { enabled: false },
      },
    });
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
        Layer.provideMerge(
          layerEnvironment({
            getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
            settings: {
              ...DEFAULT_SERVER_SETTINGS,
              mcpServers: {
                docs: {
                  enabled: true,
                  transport: { type: "stdio", command: "docs-mcp", args: [], env: [] },
                },
              },
              projectSettingsOverrides: {
                [projectId]: { defaultAutoPull: false, mcpServers: { linear } },
              },
            },
            updateProjectMcpServer: (id, name, server) =>
              Effect.sync(() => {
                saved = [id, name, server];
                return {
                  ...DEFAULT_SERVER_SETTINGS,
                  projectSettingsOverrides: {
                    [id]: { mcpServers: { linear, [name]: server! } },
                  },
                };
              }),
          }),
        ),
      ),
    ),
  );
});
