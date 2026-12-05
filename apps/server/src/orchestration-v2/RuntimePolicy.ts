import {
  isPinnedAgentThread,
  isPrimaryCoordinator,
  isRuntimeModeAbove,
  managedRuntimeModeCeilingMessage,
  ModelSelection,
  OrchestrationV2AppThread,
  ProjectId,
  ProviderInstanceId,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import { agentContextFullChoice } from "@t3tools/shared/agentContextPolicy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as ProjectStore from "./ProjectStore.ts";

export class RuntimePolicyResolveError extends Schema.TaggedError<RuntimePolicyResolveError>()(
  "RuntimePolicyResolveError",
  {
    projectId: ProjectId,
    providerInstanceId: ProviderInstanceId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to resolve runtime policy for provider instance ${this.providerInstanceId} in project ${this.projectId}.`;
  }
}

export class RuntimePolicyThreadConfigUnsupportedError extends Schema.TaggedError<RuntimePolicyThreadConfigUnsupportedError>()(
  "RuntimePolicyThreadConfigUnsupportedError",
  {
    providerInstanceId: ProviderInstanceId,
    field: Schema.Literals(["environment", "instructions"]),
  },
) {
  override get message(): string {
    return `Provider instance ${this.providerInstanceId} cannot apply a thread's ${this.field}. Pick a provider that orchestrator_capabilities lists with thread${this.field === "environment" ? "Environment" : "Instructions"}: true.`;
  }
}

/**
 * A turn would start in a mode above the policy's ceiling. The orchestrator refuses those when
 * they are dispatched; this catches the ones it never saw, such as a run resumed after a restart
 * on a thread whose mode predates the policy.
 */
export class RuntimePolicyAboveCeilingError extends Schema.TaggedError<RuntimePolicyAboveCeilingError>()(
  "RuntimePolicyAboveCeilingError",
  {
    threadId: ThreadId,
    runtimeMode: RuntimeMode,
    maxRuntimeMode: RuntimeMode,
    organization: Schema.String,
  },
) {
  override get message(): string {
    return `${managedRuntimeModeCeilingMessage(this.organization, this.maxRuntimeMode)} Switch this thread's mode to continue.`;
  }
}

export const isRuntimePolicyAboveCeilingError = Schema.is(RuntimePolicyAboveCeilingError);

export const RuntimePolicyV2Error = Schema.Union([
  RuntimePolicyResolveError,
  RuntimePolicyThreadConfigUnsupportedError,
  RuntimePolicyAboveCeilingError,
]);
export type RuntimePolicyV2Error = typeof RuntimePolicyV2Error.Type;

export const RuntimePolicyV2Override = Schema.Struct({
  cwd: Schema.optional(Schema.String),
  approvalPolicy: Schema.optional(Schema.Unknown),
  sandboxPolicy: Schema.optional(Schema.Unknown),
  reasoningEffort: Schema.optional(Schema.String),
});
export type RuntimePolicyV2Override = typeof RuntimePolicyV2Override.Type;

export interface RuntimePolicyV2Shape {
  readonly resolve: (input: {
    readonly thread: OrchestrationV2AppThread;
    readonly modelSelection: ModelSelection;
  }) => Effect.Effect<ProviderAdapter.ProviderAdapterV2RuntimePolicy, RuntimePolicyV2Error>;
  /** Refuses a thread environment or instructions the instance's adapter would not apply. */
  readonly assertThreadConfigSupported: (
    input: Pick<OrchestrationV2AppThread, "environment" | "instructions"> & {
      readonly providerInstanceId: ProviderInstanceId;
    },
  ) => Effect.Effect<void, RuntimePolicyThreadConfigUnsupportedError>;
}

export class RuntimePolicyV2 extends Context.Service<RuntimePolicyV2, RuntimePolicyV2Shape>()(
  "t3/orchestration-v2/RuntimePolicy/RuntimePolicyV2",
) {}

const threadConfigOf = (thread: OrchestrationV2AppThread) => ({
  ...(thread.environment === undefined ? {} : { environment: thread.environment }),
  ...(thread.instructions === undefined ? {} : { instructions: thread.instructions }),
});

/** The mode an instance actually runs: one it does not list falls back to approval-required. */
export function providerRuntimeMode(
  runtimeMode: RuntimeMode,
  supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined,
): RuntimeMode {
  return supportedRuntimeModes === undefined ||
    supportedRuntimeModes.length === 0 ||
    supportedRuntimeModes.includes(runtimeMode)
    ? runtimeMode
    : "approval-required";
}

const refuseAboveCeiling = (
  managedPolicy: ServerSettings.ServerSettingsService["Service"]["managedPolicy"],
  thread: OrchestrationV2AppThread,
) => {
  const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
  return managedPolicy !== undefined &&
    maxRuntimeMode !== undefined &&
    isRuntimeModeAbove(thread.runtimeMode, maxRuntimeMode)
    ? Effect.fail(
        new RuntimePolicyAboveCeilingError({
          threadId: thread.id,
          runtimeMode: thread.runtimeMode,
          maxRuntimeMode,
          organization: managedPolicy.organization,
        }),
      )
    : Effect.void;
};

/** Lays the policy's ceiling over another runtime policy, as `layerFromProjectStore` does. */
export const layerEnforcingCeiling: Layer.Layer<
  RuntimePolicyV2,
  never,
  RuntimePolicyV2 | ServerSettings.ServerSettingsService
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicyV2;
    const { managedPolicy } = yield* ServerSettings.ServerSettingsService;
    return RuntimePolicyV2.of({
      assertThreadConfigSupported: base.assertThreadConfigSupported,
      resolve: Effect.fn("RuntimePolicyV2.resolveWithinCeiling")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        return yield* base.resolve(input);
      }),
    });
  }),
);

export const layerFromProjectStore: Layer.Layer<
  RuntimePolicyV2,
  never,
  | ProjectStore.ProjectStoreV2
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ServerSettings.ServerSettingsService
  | WorkspaceFolders.WorkspaceFolders
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    const workspaceFolders = yield* WorkspaceFolders.WorkspaceFolders;
    const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    // The same ceiling the orchestrator enforces, fixed for the server's life.
    const { managedPolicy } = yield* ServerSettings.ServerSettingsService;
    const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
    const assertThreadConfigSupported: RuntimePolicyV2Shape["assertThreadConfigSupported"] =
      Effect.fn("RuntimePolicyV2.assertThreadConfigSupported")(function* (input) {
        if (input.environment === undefined && input.instructions === undefined) return;
        const instance = yield* providerInstances.getInstance(input.providerInstanceId);
        const supported =
          instance === undefined
            ? undefined
            : (yield* instance.orchestrationAdapter
                .getCapabilities()
                .pipe(Effect.orElseSucceed(() => undefined)))?.threadConfig;
        const field =
          input.environment !== undefined && supported?.environment !== true
            ? "environment"
            : input.instructions !== undefined && supported?.instructions !== true
              ? "instructions"
              : undefined;
        if (field !== undefined)
          return yield* new RuntimePolicyThreadConfigUnsupportedError({
            providerInstanceId: input.providerInstanceId,
            field,
          });
      });
    return RuntimePolicyV2.of({
      assertThreadConfigSupported,
      resolve: Effect.fn("RuntimePolicyV2.resolve")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        const instance = yield* providerInstances.getInstance(input.modelSelection.instanceId);
        const supportedRuntimeModes =
          instance === undefined
            ? undefined
            : (yield* instance.snapshot.getSnapshot).supportedRuntimeModes;
        // A provider switch or fork can move a thread onto an adapter that would drop these.
        yield* assertThreadConfigSupported({
          ...threadConfigOf(input.thread),
          providerInstanceId: input.modelSelection.instanceId,
        });
        const resolveError = (cause: unknown) =>
          new RuntimePolicyResolveError({
            projectId: input.thread.projectId,
            providerInstanceId: input.modelSelection.instanceId,
            cause,
          });
        // A worktree turn needs no project for its folder, so a failed read leaves the defaults.
        const read = yield* Effect.result(projects.get(input.thread.projectId));
        const project = Result.isSuccess(read) ? Option.getOrUndefined(read.success) : undefined;
        const cwd = input.thread.worktreePath ?? project?.workspaceRoot;
        if (cwd === undefined)
          return yield* resolveError(Result.isFailure(read) ? read.failure : "Project not found.");
        // The turn can still run in its own cwd, as a single-folder thread does.
        const workspace = yield* workspaceFolders
          .forThread({
            projectId: input.thread.projectId,
            worktreePath: input.thread.worktreePath,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Could not resolve the thread's tracked folders.", cause).pipe(
                Effect.as(undefined),
              ),
            ),
          );
        return ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: providerRuntimeMode(input.thread.runtimeMode, supportedRuntimeModes),
          interactionMode: input.thread.interactionMode,
          cwd,
          ...threadConfigOf(input.thread),
          ...(maxRuntimeMode === undefined ? {} : { maxRuntimeMode }),
          ...(project?.leanClaudeStartup === true ? { leanClaudeStartup: true } : {}),
          // Workers, crew and other threads keep the full set; only the project's coordinator never edits code.
          ...(project?.leanT3Instructions === true && isPrimaryCoordinator(input.thread)
            ? { leanT3Instructions: true }
            : {}),
          ...(isPinnedAgentThread(input.thread) && agentContextFullChoice(project) === "newSession"
            ? { newSessionWhenContextFull: true }
            : {}),
          ...(project?.idleCompaction === undefined || project.idleCompaction === "default"
            ? {}
            : { idleCompaction: project.idleCompaction }),
          ...(workspace === undefined || workspace.folders.length === 0 ? {} : { workspace }),
        });
      }),
    });
  }),
);

export function layerWithOverride(
  override: RuntimePolicyV2Override,
): Layer.Layer<RuntimePolicyV2, never, RuntimePolicyV2> {
  return Layer.effect(
    RuntimePolicyV2,
    Effect.gen(function* () {
      const base = yield* RuntimePolicyV2;
      return {
        assertThreadConfigSupported: base.assertThreadConfigSupported,
        resolve: (input) =>
          base.resolve(input).pipe(
            Effect.map((policy) =>
              ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
                ...policy,
                ...(override.cwd === undefined ? {} : { cwd: override.cwd }),
                ...(override.approvalPolicy === undefined
                  ? {}
                  : { approvalPolicy: override.approvalPolicy }),
                ...(override.sandboxPolicy === undefined
                  ? {}
                  : { sandboxPolicy: override.sandboxPolicy }),
                ...(override.reasoningEffort === undefined
                  ? {}
                  : { reasoningEffort: override.reasoningEffort }),
              }),
            ),
          ),
      } satisfies RuntimePolicyV2Shape;
    }),
  );
}
