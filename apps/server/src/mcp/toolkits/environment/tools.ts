import {
  BackgroundActivityProfile,
  BackgroundActivityProfileSelection,
  ExecutionEnvironmentDescriptor,
  IsoDateTime,
  ModelRouting,
  Objectives,
  OrchestrationV2CausedBy,
  OrchestratorMcpCausedBy,
  HostPressureLevel,
  McpServerName,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFromThread,
  OrchestratorMcpTypedIn,
  OrchestratorMcpFailure,
  ProjectId,
  ProviderInstanceId,
  RestartRequest,
  RestartRequestStatus,
  RunId,
  ServerSettings,
  SecretRef,
  ServerSettingsPatch,
  ThreadId,
  TrimmedNonEmptyString,
  UsageDay,
  UsageOriginReasons,
} from "@t3tools/contracts";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as UsageClaims from "../../../usage/UsageClaims.ts";
import * as UsageLimitsOnDemand from "../../../usage/UsageLimitsOnDemand.ts";
import * as UsageOrigins from "../../../usage/UsageOrigins.ts";
import * as UsageService from "../../../usage/UsageService.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as McpSignIn from "../../../mcpApps/McpSignIn.ts";
import * as HostResources from "../../../resourceTelemetry/HostResources.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as SecretRequests from "../../../secrets/SecretRequests.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const PreferenceFields = {
  defaultThreadEnvMode: ServerSettings.fields.defaultThreadEnvMode,
  newWorktreesStartFromOrigin: ServerSettings.fields.newWorktreesStartFromOrigin,
  enableProviderUpdateChecks: ServerSettings.fields.enableProviderUpdateChecks,
  backgroundActivity: Schema.Struct({ profile: BackgroundActivityProfileSelection }),
  sourceControlWritingStyle: Schema.Struct({
    mode: Schema.String,
    followChangeRequestTemplates: Schema.Boolean,
    customInstructions: Schema.String,
    truncated: Schema.Boolean,
  }),
};
const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ServerEnvironment.ServerEnvironment,
    Settings.ServerSettingsService,
    ThreadCommandExecutor.ThreadCommandExecutor,
    Orchestrator.OrchestratorV2,
    HostResources.HostResources,
    McpSignIn.McpSignIn,
  ],
};
const Machine = Schema.Struct({
  pressure: Schema.Struct({
    memory: HostPressureLevel,
    cpu: HostPressureLevel,
    io: HostPressureLevel,
    disk: HostPressureLevel,
  }).annotate({
    description:
      "Whether work here is stalling, by cause. `none` is fine even when busy; `elevated` slows agents; `severe` stalls or fails them.",
  }),
  cpuCount: Schema.Number,
  cpuUsedPercent: Schema.NullOr(Schema.Number),
  memoryAvailableGb: Schema.Number,
  memoryTotalGb: Schema.Number,
  diskFreeGb: Schema.NullOr(Schema.Number),
});
const EnvironmentReadTool = Tool.make("t3_environment_read", {
  ...shared,
  description:
    "Read this server's identity, preferences and current machine load. To pick the least loaded machine, read each linked environment and compare `machine`. Providers and models: `orchestrator_capabilities`.",
  parameters: Schema.Struct({ environmentId: OrchestratorMcpEnvironmentTarget }),
  success: Schema.Struct({
    environmentId: ExecutionEnvironmentDescriptor.fields.environmentId,
    label: Schema.String,
    serverVersion: Schema.String,
    platform: ExecutionEnvironmentDescriptor.fields.platform,
    preferences: Schema.Struct(PreferenceFields),
    /** Absent from older servers. */
    machine: Schema.optionalKey(Machine),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const EnvironmentPreferencesTool = Tool.make("t3_environment_preferences_update", {
  ...shared,
  description:
    "Update environment-wide preferences. Live full-access or default caller thread only. Omitted fields are unchanged; `customInstructions: ''` clears it.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    defaultThreadEnvMode: ServerSettingsPatch.fields.defaultThreadEnvMode,
    newWorktreesStartFromOrigin: ServerSettingsPatch.fields.newWorktreesStartFromOrigin,
    enableProviderUpdateChecks: ServerSettingsPatch.fields.enableProviderUpdateChecks,
    backgroundActivity: Schema.optionalKey(Schema.Struct({ profile: BackgroundActivityProfile })),
    sourceControlWritingStyle: ServerSettingsPatch.fields.sourceControlWritingStyle,
  }),
  success: Schema.Struct(PreferenceFields),
}).annotate(Tool.Destructive, true);
const ObjectivesSetTool = Tool.make("t3_objectives_set", {
  ...shared,
  description:
    "Replace the user's high level objectives, shown atop T3's Bridge tab. `markdown`: the whole list, one bullet each (**Name** then a sentence or two); null clears them.",
  parameters: Schema.Struct({
    markdown: Schema.NullOr(Objectives.fields.markdown),
  }),
  success: Schema.Struct({ objectives: Schema.NullOr(Objectives) }),
}).annotate(Tool.Destructive, true);
const RoutingSetTool = Tool.make("t3_routing_set", {
  ...shared,
  description:
    "Replace the model routing table shown in T3's Bridge tab. `markdown`: the whole table, one rule per row; null clears it.",
  parameters: Schema.Struct({
    markdown: Schema.NullOr(ModelRouting.fields.markdown),
  }),
  success: Schema.Struct({ modelRouting: Schema.NullOr(ModelRouting) }),
}).annotate(Tool.Destructive, true);
const RestartRequestTool = Tool.make("t3_restart_request", {
  ...shared,
  dependencies: [...shared.dependencies, UsageOrigins.UsageOrigins],
  description:
    "Ask T3 to wait for a restart (e.g. installing a build). Running turns finish; new messages queue held and send after it. T3 never restarts itself: restart it once `t3_restart_status` reports `drained`. `causedBy`: the prompt whose work it installs.",
  parameters: Schema.Struct({
    reason: RestartRequest.fields.reason,
    causedBy: Schema.optional(OrchestratorMcpCausedBy),
    fromThread: Schema.optional(OrchestratorMcpFromThread),
  }),
  success: RestartRequestStatus,
}).annotate(Tool.Destructive, true);
const UsageClaimTool = Tool.make("t3_usage_claim", {
  ...shared,
  dependencies: [
    ...shared.dependencies,
    UsageClaims.UsageClaims,
    UsageOrigins.UsageOrigins,
    Path.Path,
  ],
  description:
    "Count work Usage can't trace on its own. Target one of: `sessionId` (native id) or an absolute `directory`, for sessions run outside T3 (a pipeline, a CLI run); `threadId` + `runId` (alone, its turn running now), for a turn whose prompt has no cause (a wake). Give `causedBy` (the prompt behind it), `fromThread` (count it with that thread's work), `device` (`phone` for a voice journal), `process` (`incident`: handling an alert, or a fix made unasked; on the computer) or, on a turn, `typedIn`; work a claimed turn causes inherits it. `from` (ISO time) claims a session from then until a later `from`. Claiming again replaces it, unless `ifUnclaimed` keeps the first (`kept`); `causedBy: null` removes it. A coordinator's unclaimed turn counts as upkeep. Your own worktree needs no claim.",
  parameters: Schema.Struct({
    sessionId: Schema.optional(TrimmedNonEmptyString),
    from: Schema.optional(IsoDateTime),
    directory: Schema.optional(TrimmedNonEmptyString),
    threadId: Schema.optional(ThreadId),
    runId: Schema.optional(RunId),
    causedBy: Schema.optional(Schema.NullOr(OrchestratorMcpCausedBy)),
    fromThread: Schema.optional(OrchestratorMcpFromThread),
    device: Schema.optional(Schema.Literals(["phone", "computer"])),
    process: Schema.optional(Schema.Literal("incident")),
    typedIn: Schema.optional(OrchestratorMcpTypedIn),
    ifUnclaimed: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    sessionId: Schema.optional(Schema.String),
    from: Schema.optional(IsoDateTime),
    directory: Schema.optional(Schema.String),
    threadId: Schema.optional(ThreadId),
    runId: Schema.optional(RunId),
    causedBy: Schema.NullOr(OrchestrationV2CausedBy),
    reason: Schema.optional(Schema.String),
    device: Schema.NullOr(Schema.Literals(["phone", "computer"])),
    kept: Schema.optional(Schema.Literal(true)),
  }),
}).annotate(Tool.Destructive, false);
const UsageReasonsTool = Tool.make("t3_usage_reasons", {
  ...shared,
  dependencies: [...shared.dependencies, UsageService.UsageService],
  description:
    "Read Usage tokens by why they count to the phone or computer. `byDefault` rows lack device evidence and count to the computer; `reason` says what is missing. Window: `days` (7) ending `untilDay` (today) in `timeZone` (the server's).",
  parameters: Schema.Struct({
    days: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 366 }))),
    untilDay: Schema.optional(UsageDay),
    timeZone: Schema.optional(TrimmedNonEmptyString),
  }),
  success: UsageOriginReasons,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const UsageLimitsRefreshTool = Tool.make("t3_usage_limits_refresh", {
  ...shared,
  dependencies: [...shared.dependencies, UsageLimitsOnDemand.UsageLimitsOnDemand],
  description:
    "Read provider instances' usage limits now when their saved reading is older than `maxAgeSeconds` (30 at least), even while background reads are paused. `instanceIds` (default every instance with limits). Calls at once share one read; a failed read keeps the old reading and is not retried for a minute (`waiting`).",
  parameters: Schema.Struct({
    maxAgeSeconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    instanceIds: Schema.optional(Schema.Array(ProviderInstanceId)),
  }),
  success: Schema.Struct({ instances: Schema.Array(UsageLimitsOnDemand.UsageLimitsReading) }),
})
  .annotate(Tool.Destructive, false)
  // FirstMate's sizing calls it as an outside client; no agent in a thread needs it.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromThreads);
const RestartStatusTool = Tool.make("t3_restart_status", {
  ...shared,
  description: "Read the pending restart. `activeTurns` counts every running turn, yours too.",
  success: RestartRequestStatus,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const RestartCancelTool = Tool.make("t3_restart_cancel", {
  ...shared,
  description: "Cancel the pending restart; held messages send now.",
  success: RestartRequestStatus,
}).annotate(Tool.Destructive, false);
// A secret is never a plain value: settings.json holds plain values as written.
const McpValueRead = Schema.Union([Schema.String, Schema.Struct({ stored: Schema.Boolean })]);
const McpValueWrite = Schema.Union([
  Schema.String,
  Schema.Struct({ secretRef: SecretRef, prefix: Schema.optionalKey(Schema.String) }),
  Schema.Struct({ stored: Schema.Literal(true) }),
]);
const mcpServerFields = <Value extends Schema.Top>(value: Value) =>
  Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    command: Schema.optionalKey(TrimmedNonEmptyString),
    args: Schema.optionalKey(Schema.Array(Schema.String)),
    env: Schema.optionalKey(Schema.Record(TrimmedNonEmptyString, value)),
    url: Schema.optionalKey(TrimmedNonEmptyString),
    headers: Schema.optionalKey(Schema.Record(TrimmedNonEmptyString, value)),
    oauth: Schema.optionalKey(
      Schema.Struct({
        clientId: TrimmedNonEmptyString,
        clientSecret: Schema.optionalKey(value),
      }),
    ),
  });
const mcpShared = {
  ...shared,
  dependencies: [...shared.dependencies, SecretRequests.SecretRequests, Project.ProjectService],
};
const McpServersReadTool = Tool.make("t3_mcp_servers_read", {
  ...mcpShared,
  description:
    "List the MCP servers this environment gives agents, or with `projectId` that project's own entries. A secret shows as `{ stored }`.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
  }),
  success: Schema.Struct({
    servers: Schema.Record(McpServerName, mcpServerFields(McpValueRead)),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const McpServerUpdateTool = Tool.make("t3_mcp_server_update", {
  ...mcpShared,
  description:
    "Add, replace or remove (`server: null`) an MCP server this environment gives agents. Live full-access or default caller only. `command` (+ `args`, `env`) or `url` (+ `headers`, `oauth` for a client the user registered with a server that needs one, such as Google's). Values are saved as written, so a secret is `${ENV_VAR}`, `{ secretRef, prefix? }` from `request_secret`, or `{ stored: true }` to keep one. With `projectId`, that project only; there `{ enabled }` alone switches the environment's server.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: Schema.optional(ProjectId),
    name: McpServerName,
    server: Schema.NullOr(mcpServerFields(McpValueWrite)),
  }),
  success: Schema.Struct({
    servers: Schema.Record(McpServerName, mcpServerFields(McpValueRead)),
  }),
}).annotate(Tool.Destructive, true);
export const EnvironmentToolkit = Toolkit.make(
  EnvironmentReadTool,
  EnvironmentPreferencesTool,
  ObjectivesSetTool,
  RoutingSetTool,
  RestartRequestTool,
  RestartStatusTool,
  RestartCancelTool,
  UsageClaimTool,
  UsageReasonsTool,
  UsageLimitsRefreshTool,
  McpServersReadTool,
  McpServerUpdateTool,
);
