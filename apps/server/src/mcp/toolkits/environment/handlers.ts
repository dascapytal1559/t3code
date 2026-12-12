import {
  type McpServerConfig,
  type McpServerProjectOverride,
  type McpServerVariable,
  OrchestratorMcpFailure,
  type OrchestratorMcpFromThread,
  type OrchestratorMcpTypedIn,
  type ProjectId,
  RunId,
  type SecretRef,
  type ServerSettings,
  type ThreadId,
  type ServerSettingsPatch,
  UsageDay,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as UsageClaims from "../../../usage/UsageClaims.ts";
import * as UsageLabels from "../../../usage/UsageLabels.ts";
import * as UsageLimitsOnDemand from "../../../usage/UsageLimitsOnDemand.ts";
import * as UsageOrigins from "../../../usage/UsageOrigins.ts";
import * as UsageService from "../../../usage/UsageService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as HostResources from "../../../resourceTelemetry/HostResources.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as McpSignIn from "../../../mcpApps/McpSignIn.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { bindUsageOrigin, readCaller, unavailable, verifyCause } from "../../threadAccess.ts";
import { EnvironmentToolkit } from "./tools.ts";

const invalidRequest = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const decodeUsageDay = Schema.decodeSync(UsageDay);

/** The run of the thread's turn running now, or ended up to five minutes ago. */
const runningTurn = Effect.fn("mcp.usageClaimRunningTurn")(function* (threadId: ThreadId) {
  const origins = yield* UsageOrigins.UsageOrigins;
  const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
  const bound = yield* origins.originAt(threadId, nowMs).pipe(Effect.mapError(unavailable));
  if (bound === null) return yield* invalidRequest(`thread ${threadId} was not found.`);
  if (bound.runId === null)
    return yield* invalidRequest(`thread ${threadId} has no turn running now.`);
  return RunId.make(bound.runId);
});

/** A running turn's name is its born label; the label pass also finds it, a few seconds later. */
const nameRunningTurn = (runId: string) =>
  Effect.serviceOption(UsageLabels.UsageLabels).pipe(
    Effect.flatMap((labels) =>
      Option.isNone(labels) ? Effect.void : labels.value.named(runId).pipe(Effect.asVoid),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning("Usage could not write a named turn's labels", { runId, cause }),
    ),
  );

/** A claim on where a task's thread counts its work now (or at `at`), bound by value. */
const boundClaim = Effect.fn("mcp.boundUsageClaim")(function* (
  threads: Parameters<typeof bindUsageOrigin>[0],
  fromThread: OrchestratorMcpFromThread,
) {
  // Any caller may name a task's thread: the claim is about the work, not the caller's turn.
  const bound = yield* bindUsageOrigin(threads, fromThread, undefined);
  if (bound === null) return yield* unavailable();
  const stored = UsageOrigins.storedOrigin(bound.key, bound.atMs);
  if (stored === undefined)
    return yield* invalidRequest(
      `fromThread: thread ${fromThread.threadId}'s work counts to no device then; nothing was claimed.`,
    );
  const { origin, ...binding } = stored;
  return {
    device: origin,
    bound: { ...binding, threadId: fromThread.threadId },
  } satisfies UsageClaims.UsageClaimValue;
});

const typedInClaim = Effect.fn("mcp.typedInUsageClaim")(function* (
  typedIn: OrchestratorMcpTypedIn,
) {
  const key = UsageOrigins.typedInOrigin(typedIn.userAgent);
  if (key === undefined)
    return yield* invalidRequest(
      "typedIn: that browser is neither a phone nor a computer; nothing was claimed.",
    );
  return UsageOrigins.declaredClaim(key);
});
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MARK = /^\p{M}/u;

// Keep whole grapheme clusters within the code point limit so a flag or joined emoji is never cut.
function cutInstructions(text: string, limit: number) {
  const starts: number[] = [];
  let count = 0;
  for (const { index, segment } of graphemes.segment(text)) {
    count += Array.from(segment).length;
    if (count > limit) {
      // Segmenter splits some dependent vowel signs (Myanmar ါ) off their letter; drop the letter too.
      let end = index;
      while (end > 0 && MARK.test(text.slice(end, end + 2))) end = starts.pop() ?? 0;
      return { text: text.slice(0, end), truncated: true };
    }
    starts.push(index);
  }
  return { text, truncated: false };
}

export function preferences(settings: ServerSettings) {
  const {
    defaultThreadEnvMode,
    newWorktreesStartFromOrigin,
    enableProviderUpdateChecks,
    backgroundActivity,
    sourceControlWritingStyle,
  } = settings;
  const instructions = cutInstructions(sourceControlWritingStyle.customInstructions, 4000);
  return {
    defaultThreadEnvMode,
    newWorktreesStartFromOrigin,
    enableProviderUpdateChecks,
    backgroundActivity: { profile: backgroundActivity.profile },
    sourceControlWritingStyle: {
      ...sourceControlWritingStyle,
      customInstructions: instructions.text,
      truncated: instructions.truncated,
    },
  };
}
type McpServerEntry = McpServerConfig | McpServerProjectOverride;

/** MCP servers as `t3_mcp_servers_read` shows them: a secret only as `{ stored }`. */
function mcpServersView(servers: { readonly [name: string]: McpServerEntry }) {
  const values = (variables: ReadonlyArray<McpServerVariable>) =>
    Object.fromEntries(
      variables.map((variable) => [
        variable.name,
        variable.sensitive ? { stored: variable.value !== "" } : variable.value,
      ]),
    );
  return {
    servers: Object.fromEntries(
      Object.entries(servers).map(([name, { enabled, transport }]) => [
        name,
        transport === undefined
          ? { enabled }
          : transport.type === "stdio"
            ? {
                enabled,
                command: transport.command,
                args: transport.args,
                env: values(transport.env),
              }
            : {
                enabled,
                url: transport.url,
                headers: values(transport.headers),
                ...(transport.oauth === undefined
                  ? {}
                  : {
                      oauth: {
                        clientId: transport.oauth.clientId,
                        ...(transport.oauth.clientSecret === undefined
                          ? {}
                          : {
                              clientSecret: transport.oauth.clientSecret.sensitive
                                ? { stored: transport.oauth.clientSecret.value !== "" }
                                : transport.oauth.clientSecret.value,
                            }),
                      },
                    }),
              },
      ]),
    ),
  };
}

type McpValue =
  | string
  | { readonly secretRef: SecretRef; readonly prefix?: string }
  | { readonly stored: true };
interface McpServerInput {
  readonly enabled?: boolean;
  readonly command?: string;
  readonly args?: ReadonlyArray<string>;
  readonly env?: { readonly [name: string]: McpValue };
  readonly url?: string;
  readonly headers?: { readonly [name: string]: McpValue };
  readonly oauth?: { readonly clientId: string; readonly clientSecret?: McpValue };
}
const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const mcpServerConfig = Effect.fn("EnvironmentToolkit.mcpServerConfig")(function* (
  server: McpServerInput,
  existing: McpServerEntry | undefined,
  projectId: ProjectId | undefined,
) {
  if ((server.command === undefined) === (server.url === undefined)) {
    return yield* invalid("Give either `command` or `url`.");
  }
  if (server.command !== undefined && server.headers !== undefined) {
    return yield* invalid("`headers` go with `url`.");
  }
  if (server.url !== undefined && (server.args !== undefined || server.env !== undefined)) {
    return yield* invalid("`args` and `env` go with `command`.");
  }
  if (server.command !== undefined && server.oauth !== undefined) {
    return yield* invalid("`oauth` goes with `url`.");
  }
  const entries = Object.entries(
    (server.command === undefined ? server.headers : server.env) ?? {},
  );
  // Keys are stored per transport (env or header), so one survives only on the same transport.
  const transport = existing?.transport;
  const sameTransport =
    transport !== undefined && (server.command !== undefined) === (transport.type === "stdio");
  const stored = new Set(
    (!sameTransport ? [] : transport.type === "stdio" ? transport.env : transport.headers).flatMap(
      (variable) => (variable.sensitive && variable.value !== "" ? [variable.name] : []),
    ),
  );
  // Checked before any secretRef is used: each one is good for a single save.
  for (const [name, value] of entries) {
    if (typeof value === "string") continue;
    if ("stored" in value && !stored.has(name)) {
      return yield* invalid(`No secret is stored for ${name}.`);
    }
    if ("secretRef" in value && projectId === undefined) {
      return yield* invalid("A `secretRef` can only be used from the thread that asked for it.");
    }
  }
  const oauthSecret = server.oauth?.clientSecret;
  const storedOAuthSecret =
    transport?.type === "http" &&
    transport.oauth?.clientSecret?.sensitive === true &&
    transport.oauth.clientSecret.value !== "";
  if (oauthSecret !== undefined && typeof oauthSecret !== "string") {
    if ("stored" in oauthSecret && !storedOAuthSecret) {
      return yield* invalid("No OAuth client secret is stored for this server.");
    }
    if ("secretRef" in oauthSecret && projectId === undefined) {
      return yield* invalid("A `secretRef` can only be used from the thread that asked for it.");
    }
  }
  const secretRequests = yield* SecretRequests.SecretRequests;
  const variables = yield* Effect.forEach(
    entries,
    ([name, value]): Effect.Effect<McpServerVariable, OrchestratorMcpFailure> =>
      typeof value === "string"
        ? Effect.succeed({ name, value, sensitive: false })
        : "stored" in value
          ? Effect.succeed({ name, value: "", sensitive: true, valueRedacted: true })
          : secretRequests.consume({ ref: value.secretRef, projectId: projectId! }).pipe(
              Effect.mapError((error) => invalid(error.message)),
              Effect.map((secret) => ({
                name,
                value: (value.prefix ?? "") + secret,
                sensitive: true,
              })),
            ),
  );
  const clientSecret =
    oauthSecret === undefined
      ? undefined
      : typeof oauthSecret === "string"
        ? { value: oauthSecret, sensitive: false }
        : "stored" in oauthSecret
          ? { value: "", sensitive: true, valueRedacted: true }
          : yield* secretRequests
              .consume({ ref: oauthSecret.secretRef, projectId: projectId! })
              .pipe(
                Effect.mapError((error) => invalid(error.message)),
                Effect.map((secret) => ({
                  value: (oauthSecret.prefix ?? "") + secret,
                  sensitive: true,
                })),
              );
  const oauth =
    server.oauth === undefined
      ? {}
      : {
          oauth: {
            clientId: server.oauth.clientId,
            ...(clientSecret === undefined ? {} : { clientSecret }),
          },
        };
  return {
    enabled: server.enabled ?? true,
    transport:
      server.command === undefined
        ? { type: "http" as const, url: server.url!, headers: variables, ...oauth }
        : {
            type: "stdio" as const,
            command: server.command,
            args: server.args ?? [],
            env: variables,
          },
  } satisfies McpServerConfig;
});

/** A project's entry: its own server, or with only `enabled`, a switch on the environment's. */
const projectServerEntry = Effect.fn("EnvironmentToolkit.projectServerEntry")(function* (
  server: McpServerInput,
  existing: McpServerProjectOverride | undefined,
  inherited: McpServerConfig | undefined,
  projectId: ProjectId | undefined,
) {
  if (server.command !== undefined || server.url !== undefined) {
    return yield* mcpServerConfig(server, existing, projectId);
  }
  if (server.args !== undefined || server.env !== undefined || server.headers !== undefined) {
    return yield* invalid(
      "Give `command` or `url`, or only `enabled` to switch the environment's.",
    );
  }
  if (inherited === undefined) {
    return yield* invalid("The environment has no server by that name to switch.");
  }
  return { enabled: server.enabled ?? true } satisfies McpServerProjectOverride;
});

const requireProject = Effect.fn("EnvironmentToolkit.requireProject")(function* (
  projectId: ProjectId,
) {
  const projects = yield* Project.ProjectService;
  const project = yield* projects.getById(projectId).pipe(Effect.mapError(unavailable));
  if (Option.isNone(project)) return yield* invalid("The project was not found.");
});

const GB = 1e9;
const gigabytes = (bytes: number) => Math.round((bytes / GB) * 10) / 10;

const machine = Effect.gen(function* () {
  const hostResources = yield* HostResources.HostResources;
  const [snapshot, pressure] = yield* Effect.all([hostResources.read, hostResources.readPressure], {
    concurrency: "unbounded",
  });
  return {
    pressure: {
      memory: pressure.memory,
      cpu: pressure.cpu,
      io: pressure.io,
      disk: pressure.disk,
    },
    cpuCount: snapshot.cpuCount,
    cpuUsedPercent:
      snapshot.cpuUtilization === null ? null : Math.round(snapshot.cpuUtilization * 100),
    memoryAvailableGb: gigabytes(snapshot.availableMemoryBytes),
    memoryTotalGb: gigabytes(snapshot.totalMemoryBytes),
    diskFreeGb:
      snapshot.diskFreeBytes === undefined || snapshot.diskFreeBytes === null
        ? null
        : gigabytes(snapshot.diskFreeBytes),
  };
});

const access = Effect.gen(function* () {
  const context = yield* readCaller();
  const environment = yield* Environment.ServerEnvironment;
  const descriptor = yield* environment.getDescriptor;
  if (descriptor.environmentId !== context.scope.environmentId)
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This credential belongs to another environment.",
    });
  return { ...context, descriptor, settings: yield* Settings.ServerSettingsService };
});
const restartStatus = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return yield* orchestrator.restartStatus.pipe(Effect.mapError(unavailable));
});
const updateSettings = Effect.fn("EnvironmentMcp.updateSettings")(function* <E, R>(
  patch: ServerSettingsPatch,
  check: Effect.Effect<unknown, E, R>,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
  const update = Effect.gen(function* () {
    // The turn may have ended, or the thread's modes changed, while this waited for the lock.
    yield* check;
    const { settings } = yield* access;
    return yield* settings.updateSettings(patch).pipe(Effect.mapError(unavailable));
  });
  return yield* scope.thread === undefined
    ? update
    : executor.withLock(scope.thread.threadId, update);
});
export const layer = McpToolAccess.toLayer(EnvironmentToolkit, {
  t3_environment_read: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const { descriptor, settings } = yield* access;
      const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
      return {
        environmentId: descriptor.environmentId,
        label: descriptor.label,
        serverVersion: descriptor.serverVersion,
        platform: descriptor.platform,
        preferences: preferences(current),
        machine: yield* machine,
      };
    }),
  ),
  t3_environment_preferences_update: McpToolAccess.writesEnvironment((patch, check) =>
    updateSettings(patch, check).pipe(Effect.map(preferences)),
  ),
  t3_objectives_set: McpToolAccess.writesEnvironment(({ markdown }, check) =>
    updateSettings({ objectives: markdown === null ? null : { markdown } }, check).pipe(
      Effect.map(({ objectives }) => ({ objectives })),
    ),
  ),
  t3_routing_set: McpToolAccess.writesEnvironment(({ markdown }, check) =>
    updateSettings({ modelRouting: markdown === null ? null : { markdown } }, check).pipe(
      Effect.map(({ modelRouting }) => ({ modelRouting })),
    ),
  ),
  // These take no thread lock: holding queues locks every thread, the caller's among them.
  t3_restart_request: McpToolAccess.writesEnvironment(({ reason, causedBy, fromThread }) =>
    Effect.gen(function* () {
      const { scope, caller, threads } = yield* access;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      // The note and continuations count where the work it installs counts.
      const bound = yield* bindUsageOrigin(threads, fromThread, caller?.id);
      yield* orchestrator.requestRestart({
        reason,
        requestedBy: caller?.title ?? scope.client?.label ?? "MCP",
        causedBy: causedBy === undefined ? undefined : yield* verifyCause(threads, causedBy),
        usageOrigin: bound === null ? undefined : UsageOrigins.storedOrigin(bound.key, bound.atMs),
      });
      return yield* restartStatus;
    }),
  ),
  t3_restart_status: McpToolAccess.reads(() => access.pipe(Effect.andThen(restartStatus))),
  t3_usage_reasons: McpToolAccess.reads(({ days = 7, untilDay, timeZone }) =>
    Effect.gen(function* () {
      yield* access;
      const zoneId = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      const zone = DateTime.zoneMakeNamed(zoneId);
      if (Option.isNone(zone)) {
        return yield* invalidRequest(`timeZone ${zoneId} is not an IANA time zone.`);
      }
      const lastDay =
        untilDay ??
        decodeUsageDay(DateTime.formatIsoDate(DateTime.setZone(yield* DateTime.now, zone.value)));
      const sinceDay = decodeUsageDay(
        DateTime.formatIsoDateUtc(
          DateTime.subtract(DateTime.makeUnsafe(`${lastDay}T00:00:00Z`), { days: days - 1 }),
        ),
      );
      const rows = yield* (yield* UsageService.UsageService)
        .readOriginReasons({ sinceDay, untilDay: lastDay, timeZone: zoneId })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      const sorted = rows.toSorted((a, b) => b.tokens - a.tokens);
      return {
        sinceDay,
        untilDay: lastDay,
        timeZone: zoneId,
        tokens: sorted.reduce((sum, row) => sum + row.tokens, 0),
        byDefaultTokens: sorted.reduce((sum, row) => sum + (row.byDefault ? row.tokens : 0), 0),
        rows: sorted,
      };
    }),
  ),
  t3_usage_limits_refresh: McpToolAccess.reads(({ maxAgeSeconds, instanceIds }) =>
    Effect.gen(function* () {
      yield* access;
      const instances = yield* (yield* UsageLimitsOnDemand.UsageLimitsOnDemand).refresh({
        maxAgeSeconds,
        instanceIds,
      });
      return { instances };
    }),
  ),
  t3_restart_cancel: McpToolAccess.writesEnvironment(() =>
    Effect.gen(function* () {
      yield* access;
      yield* (yield* Orchestrator.OrchestratorV2).cancelRestart;
      return yield* restartStatus;
    }),
  ),
  t3_usage_claim: McpToolAccess.writesEnvironment(
    ({
      sessionId,
      from,
      directory,
      threadId,
      runId,
      causedBy,
      fromThread,
      device,
      process: declared,
      typedIn,
      ifUnclaimed,
    }) =>
      Effect.gen(function* () {
        const { scope, caller, threads } = yield* access;
        const path = yield* Path.Path;
        const start = from === undefined ? undefined : DateTime.make(from);
        if (start !== undefined && Option.isNone(start))
          return yield* invalidRequest("from must be an ISO 8601 time.");
        if (start !== undefined && sessionId === undefined)
          return yield* invalidRequest("from goes only with sessionId.");
        // A thread alone names its turn running now, by the rule Usage binds work with.
        const currentRunId =
          threadId !== undefined &&
          runId === undefined &&
          sessionId === undefined &&
          directory === undefined
            ? yield* runningTurn(threadId)
            : undefined;
        const turnRunId = runId ?? currentRunId;
        const targets: UsageClaims.UsageClaimTarget[] = [
          ...(sessionId === undefined
            ? []
            : [
                {
                  kind: "session" as const,
                  sessionId,
                  ...(start === undefined ? {} : { from: start.value }),
                },
              ]),
          ...(directory === undefined ? [] : [{ kind: "directory" as const, directory }]),
          ...(turnRunId === undefined ? [] : [{ kind: "run" as const, runId: turnRunId }]),
        ];
        const target = targets.length === 1 ? targets[0]! : undefined;
        if (target === undefined)
          return yield* invalidRequest("Give exactly one of sessionId, directory or threadId.");
        if ((target.kind === "run") !== (threadId !== undefined))
          return yield* invalidRequest("threadId goes with runId, and only with runId.");
        if (target.kind === "directory" && !path.isAbsolute(target.directory))
          return yield* invalidRequest("directory must be an absolute path.");
        const values = [causedBy, fromThread, device, declared, typedIn].filter(
          (value) => value !== undefined,
        );
        if (values.length !== 1)
          return yield* invalidRequest(
            "Give exactly one of causedBy, fromThread, device, process or typedIn.",
          );
        if (typedIn !== undefined && target.kind !== "run")
          return yield* invalidRequest("typedIn goes only with a turn (threadId).");
        if (
          typedIn !== undefined &&
          (caller !== undefined || scope.client?.senderThread !== undefined)
        )
          return yield* invalidRequest(
            "typedIn: only a script outside threads names where a person typed.",
          );
        if (causedBy === null && ifUnclaimed === true)
          return yield* invalidRequest("ifUnclaimed goes only with a claim, not a removal.");
        if (runId !== undefined && threadId !== undefined) {
          const { runs } = yield* threads
            .getThreadRecords(threadId, ["runs"], { runIds: [runId] })
            .pipe(Effect.mapError(unavailable));
          if (!runs.some((run) => run.id === runId))
            return yield* invalidRequest(`run ${runId} is not a run of thread ${threadId}.`);
        }
        const claims = yield* UsageClaims.UsageClaims;
        const existing =
          ifUnclaimed === true
            ? yield* claims.stored(target).pipe(Effect.mapError(unavailable))
            : undefined;
        const claimed =
          existing !== undefined
            ? { ...existing, kept: true }
            : yield* claims
                .claim({
                  target,
                  value:
                    device !== undefined
                      ? { device }
                      : declared !== undefined
                        ? UsageOrigins.declaredClaim(UsageOrigins.DECLARED_INCIDENT)
                        : typedIn !== undefined
                          ? yield* typedInClaim(typedIn)
                          : fromThread !== undefined
                            ? yield* boundClaim(threads, fromThread)
                            : causedBy === null || causedBy === undefined
                              ? null
                              : { causedBy: yield* verifyCause(threads, causedBy) },
                  ifUnclaimed: ifUnclaimed === true,
                })
                .pipe(Effect.mapError(unavailable));
        if (claimed.target.kind === "run" && !claimed.kept)
          yield* nameRunningTurn(claimed.target.runId);
        return {
          ...(claimed.target.kind === "session"
            ? {
                sessionId: claimed.target.sessionId,
                ...(claimed.target.from === undefined
                  ? {}
                  : { from: DateTime.formatIso(claimed.target.from) }),
              }
            : claimed.target.kind === "directory"
              ? { directory: claimed.target.directory }
              : { threadId, runId: turnRunId }),
          causedBy:
            claimed.value !== null && "causedBy" in claimed.value ? claimed.value.causedBy : null,
          device: claimed.value !== null && "device" in claimed.value ? claimed.value.device : null,
          ...(claimed.value !== null && "bound" in claimed.value && claimed.value.bound
            ? { reason: claimed.value.bound.reason }
            : {}),
          ...(claimed.kept ? { kept: true as const } : {}),
        };
      }),
  ),
  t3_mcp_servers_read: McpToolAccess.reads(({ projectId }) =>
    Effect.gen(function* () {
      const { settings } = yield* access;
      const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
      if (projectId === undefined) return mcpServersView(current.mcpServers);
      yield* requireProject(projectId);
      return mcpServersView(current.projectSettingsOverrides[projectId]?.mcpServers ?? {});
    }),
  ),
  t3_mcp_server_update: McpToolAccess.writesEnvironment(({ projectId, name, server }, check) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const update = Effect.gen(function* () {
        const { caller } = yield* check;
        const { settings } = yield* access;
        const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
        if (projectId !== undefined) {
          yield* requireProject(projectId);
          const entry =
            server === null
              ? null
              : yield* projectServerEntry(
                  server,
                  current.projectSettingsOverrides[projectId]?.mcpServers?.[name],
                  current.mcpServers[name],
                  caller?.projectId,
                );
          const saved = yield* settings
            .updateProjectMcpServer(projectId, name, entry)
            .pipe(Effect.mapError(unavailable));
          return mcpServersView(saved.projectSettingsOverrides[projectId]?.mcpServers ?? {});
        }
        const config =
          server === null
            ? null
            : yield* mcpServerConfig(server, current.mcpServers[name], caller?.projectId);
        const saved = yield* (yield* McpSignIn.McpSignIn)
          .saveServer({ threadId: scope.thread?.threadId, name, config })
          .pipe(
            Effect.mapError((error) =>
              error._tag === "ProviderMcpSignInError"
                ? new OrchestratorMcpFailure({ code: "orchestration_error", message: error.detail })
                : unavailable(),
            ),
          );
        return mcpServersView(saved.mcpServers);
      });
      return yield* scope.thread === undefined
        ? update
        : executor.withLock(scope.thread.threadId, update);
    }),
  ),
});
