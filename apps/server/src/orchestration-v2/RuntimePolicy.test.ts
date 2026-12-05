import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type ManagedPolicySummary,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderCapabilities,
  ProjectId,
  ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { acpPermissionDisposition } from "@t3tools/provider-acp/server/clientPolicy";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as TaskFolderStore from "../workspace/TaskFolderStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

const projectId = ProjectId.make("project:runtime-policy");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = {
  instanceId: providerInstanceId,
  model: "gpt-5.5",
} satisfies ModelSelection;

function makeThread(input: {
  readonly now: DateTime.Utc;
  readonly worktreePath: string | null;
  readonly runtimeMode?: RuntimeMode;
  readonly coordinator?: boolean | undefined;
  readonly crewOf?: ThreadId;
}): OrchestrationV2AppThread {
  const threadId = ThreadId.make("thread:runtime-policy");
  return {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId,
    title: "Runtime policy",
    providerInstanceId,
    modelSelection,
    runtimeMode: input.runtimeMode ?? "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: input.worktreePath,
    ...(input.coordinator === undefined ? {} : { coordinator: input.coordinator }),
    ...(input.crewOf === undefined ? {} : { crewOf: input.crewOf }),
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    },
    forkedFrom: null,
    createdAt: input.now,
    updatedAt: input.now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

const grokInstanceId = ProviderInstanceId.make("grok");
const cursorInstanceId = ProviderInstanceId.make("cursor");
const antigravityInstanceId = ProviderInstanceId.make("antigravity");
const supportedRuntimeModesByInstance = new Map<ProviderInstanceId, ReadonlyArray<RuntimeMode>>([
  [grokInstanceId, ["approval-required", "auto", "full-access"]],
  [antigravityInstanceId, ["approval-required", "auto-accept-edits", "full-access"]],
]);
const threadConfigByInstance = new Map<
  ProviderInstanceId,
  OrchestrationV2ProviderCapabilities["threadConfig"]
>([
  [providerInstanceId, { environment: true, instructions: true }],
  [cursorInstanceId, { environment: false, instructions: true }],
]);
const providerInstanceFor = (instanceId: ProviderInstanceId) =>
  ({
    snapshot: {
      getSnapshot: Effect.succeed({
        supportedRuntimeModes: supportedRuntimeModesByInstance.get(instanceId),
      } as ServerProvider),
    },
    orchestrationAdapter: {
      getCapabilities: () =>
        Effect.succeed({
          threadConfig: threadConfigByInstance.get(instanceId),
        } as OrchestrationV2ProviderCapabilities),
    },
  }) as unknown as ProviderInstance;

const noWorkspace = { folders: [], extraRoots: [] };
const trackedWorkspace = {
  folders: [
    { name: "api", path: "/project-root/api", isGitRepository: true },
    { name: "docs", path: "/elsewhere/docs", isGitRepository: false },
  ],
  extraRoots: ["/elsewhere/docs"],
};

const layerWorkspaceFoldersTest = Layer.mock(WorkspaceFolders.WorkspaceFolders)({
  forThread: (input) =>
    Effect.succeed(input.worktreePath === null ? trackedWorkspace : noWorkspace),
});

const layerWithPolicy = (
  policy?: ManagedPolicySummary,
  layerWorkspaceFolders: Layer.Layer<WorkspaceFolders.WorkspaceFolders> = layerWorkspaceFoldersTest,
  projectRead?: ProjectStore.ProjectStoreV2["Service"]["get"],
) =>
  RuntimePolicy.layerFromProjectStore.pipe(
    Layer.provide(ServerSettings.layerTest({}, policy)),
    Layer.provide(layerWorkspaceFolders),
    Layer.provide(
      Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        getInstance: (instanceId) => Effect.succeed(providerInstanceFor(instanceId)),
        listInstances: Effect.succeed([]),
        listUnavailable: Effect.succeed([]),
        streamChanges: Stream.empty,
        subscribeChanges: Effect.never,
      }),
    ),
    Layer.provide(
      Layer.mock(ProjectStore.ProjectStoreV2)({
        get:
          projectRead ??
          (() =>
            Effect.succeedSome({
              projectId,
              title: "Project",
              workspaceRoot: "/project-root",
              defaultModelSelection: null,
              defaultThreadEnvMode: null,
              hasCustomTitle: false,
              autoPull: false,
              leanClaudeStartup: true,
              leanT3Instructions: true,
              faviconPath: null,
              projectIcon: null,
              scripts: [],
              trackedFolders: [],
              pinnedAt: null,
              archivedAt: null,
              createdAt: "2026-06-21T00:00:00.000Z",
              updatedAt: "2026-06-21T00:00:00.000Z",
              deletedAt: null,
            })),
      }),
    ),
  );

const layerTest = layerWithPolicy();

// The real folder resolution over a recorded task folder, for a project that tracks `/tracked/api`.
const layerTaskFolderStore = TaskFolderStore.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(NodeServices.layer),
);
const layerTaskFolderPolicy = layerWithPolicy(
  undefined,
  WorkspaceFolders.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerTaskFolderStore,
        Layer.mock(GitVcsDriver.GitVcsDriver)({}),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          get: () =>
            Effect.succeedSome({
              projectId,
              workspaceRoot: "/project-root",
              trackedFolders: [{ name: "api", path: "/tracked/api" }],
            } as never),
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
    Layer.orDie,
  ),
).pipe(Layer.provideMerge(layerTaskFolderStore));

it.layer(layerTest)("RuntimePolicyV2", (it) => {
  it.effect("asks for Antigravity command approval when a stored Auto thread falls back", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (runtimeMode: RuntimeMode) =>
        policy.resolve({
          thread: makeThread({ now, worktreePath: null, runtimeMode }),
          modelSelection: { instanceId: antigravityInstanceId, model: "test-model" },
        });
      const request = {
        sessionId: "session-1",
        toolCall: { toolCallId: "command-1", title: "Run command", kind: "execute" as const },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" as const }],
      };
      const auto = yield* resolve("auto");
      assert.equal(auto.runtimeMode, "approval-required");
      assert.equal(acpPermissionDisposition(auto, request), "ask");
      assert.equal(acpPermissionDisposition(yield* resolve("auto-accept-edits"), request), "ask");
      assert.equal(acpPermissionDisposition(yield* resolve("full-access"), request), "allow");
    }),
  );

  it.effect(
    "carries the project's lean Claude startup to threads in its folder and worktrees",
    () =>
      Effect.gen(function* () {
        const policy = yield* RuntimePolicy.RuntimePolicyV2;
        const now = yield* DateTime.now;
        for (const worktreePath of [null, "/worktree"]) {
          const resolved = yield* policy.resolve({
            thread: makeThread({ now, worktreePath }),
            modelSelection: { instanceId: providerInstanceId, model: "test-model" },
          });
          assert.isTrue(resolved.leanClaudeStartup);
        }
      }),
  );

  it.effect("gives lean T3 instructions only to the project's coordinator thread", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (coordinator: boolean | undefined, crewOf?: ThreadId) =>
        policy.resolve({
          thread: makeThread({
            now,
            worktreePath: null,
            coordinator,
            ...(crewOf ? { crewOf } : {}),
          }),
          modelSelection: { instanceId: providerInstanceId, model: "test-model" },
        });
      assert.isTrue((yield* resolve(true)).leanT3Instructions);
      assert.isUndefined((yield* resolve(false)).leanT3Instructions);
      assert.isUndefined((yield* resolve(undefined)).leanT3Instructions);
      // A crew coordinator delegates, so it keeps the full guidance.
      assert.isUndefined(
        (yield* resolve(true, ThreadId.make("thread:firstmate"))).leanT3Instructions,
      );
    }),
  );

  it.effect(
    "tells a pinned agent's Claude that it starts a new session when its context fills",
    () =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const resolve = (clearBeforeAutoCompact: boolean, coordinator: boolean | undefined) =>
          RuntimePolicy.RuntimePolicyV2.use((policy) =>
            policy.resolve({
              thread: makeThread({ now, worktreePath: null, coordinator }),
              modelSelection: { instanceId: providerInstanceId, model: "test-model" },
            }),
          ).pipe(
            Effect.provide(
              // Fresh: the suite's own policy layer is memoized with the default project.
              Layer.fresh(
                layerWithPolicy(undefined, layerWorkspaceFoldersTest, () =>
                  Effect.succeedSome({
                    projectId,
                    workspaceRoot: "/project-root",
                    clearBeforeAutoCompact,
                  } as ProjectStore.ProjectRow),
                ),
              ),
            ),
          );
        assert.isTrue((yield* resolve(true, true)).newSessionWhenContextFull);
        assert.isUndefined((yield* resolve(false, true)).newSessionWhenContextFull);
        assert.isUndefined((yield* resolve(true, undefined)).newSessionWhenContextFull);
      }),
  );

  it.effect("runs a mode the provider does not offer in Supervised", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const modeFor = (instanceId: ProviderInstanceId, runtimeMode: RuntimeMode) =>
        policy
          .resolve({
            thread: makeThread({ now, worktreePath: null, runtimeMode }),
            modelSelection: { instanceId, model: "test-model" },
          })
          .pipe(Effect.map((resolved) => resolved.runtimeMode));

      assert.equal(yield* modeFor(grokInstanceId, "auto-accept-edits"), "approval-required");
      assert.equal(yield* modeFor(grokInstanceId, "auto"), "auto");
      assert.equal(yield* modeFor(grokInstanceId, "full-access"), "full-access");
      assert.equal(yield* modeFor(providerInstanceId, "auto-accept-edits"), "auto-accept-edits");
    }),
  );

  it.effect(
    "binds the thread's environment and instructions only where the adapter applies them",
    () =>
      Effect.gen(function* () {
        const policy = yield* RuntimePolicy.RuntimePolicyV2;
        const thread = {
          ...makeThread({ now: yield* DateTime.now, worktreePath: "/worktree" }),
          environment: { FM_TASK_ID: "task-1" },
          instructions: "The launch brief is first-party.",
        };
        const resolve = (instanceId: ProviderInstanceId) =>
          policy.resolve({ thread, modelSelection: { instanceId, model: "test-model" } });

        const resolved = yield* resolve(providerInstanceId);
        assert.deepStrictEqual(resolved.environment, { FM_TASK_ID: "task-1" });
        assert.equal(resolved.instructions, "The launch brief is first-party.");

        const onCursor = yield* Effect.flip(resolve(cursorInstanceId));
        assert.equal(onCursor._tag, "RuntimePolicyThreadConfigUnsupportedError");
        assert.include(onCursor.message, "environment");
        const onGrokWithoutCapability = yield* Effect.flip(
          policy.assertThreadConfigSupported({
            providerInstanceId: grokInstanceId,
            instructions: thread.instructions,
          }),
        );
        assert.equal(onGrokWithoutCapability.field, "instructions");
        yield* policy.assertThreadConfigSupported({
          providerInstanceId: cursorInstanceId,
          instructions: thread.instructions,
        });
      }),
  );

  it.effect("carries tracked folders only for a thread in the project's own checkout", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (worktreePath: string | null) =>
        policy.resolve({ thread: makeThread({ now, worktreePath }), modelSelection });

      assert.deepEqual((yield* resolve(null)).workspace, trackedWorkspace);
      assert.notProperty(yield* resolve("/work"), "workspace");
    }),
  );
});

it.layer(layerTaskFolderPolicy)("RuntimePolicyV2 in a task folder", (it) => {
  it.effect("reaches the task folder's worktrees, never the checkouts they were made from", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const taskFolders = yield* TaskFolderStore.TaskFolderStore;
      const worktreePath = "/worktrees/task/project-root";
      yield* taskFolders.put({
        root: "/worktrees/task",
        projectId,
        projectRoot: "/project-root",
        anchor: "/",
        projectPath: worktreePath,
        projectIsWorktree: true,
        repositories: [
          {
            repositoryPath: "/tracked/api",
            worktreePath: "/worktrees/task/tracked/api",
            name: "api",
          },
        ],
      });

      const { workspace } = yield* policy.resolve({
        thread: makeThread({ now: yield* DateTime.now, worktreePath }),
        modelSelection,
      });

      assert.deepEqual(
        { folders: workspace?.folders.map((folder) => folder.path), roots: workspace?.extraRoots },
        { folders: ["/worktrees/task/tracked/api"], roots: ["/worktrees/task/tracked/api"] },
      );
    }),
  );
});

it.layer(
  layerWithPolicy({
    organization: "Example Corp",
    lockedSettings: [],
    limits: { maxRuntimeMode: "auto-accept-edits" },
  }),
)("RuntimePolicyV2 under a runtime mode ceiling", (it) => {
  it.effect("refuses to start a turn above the ceiling, such as one resumed after a restart", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (runtimeMode: RuntimeMode) =>
        policy.resolve({
          thread: makeThread({ now, worktreePath: "/work", runtimeMode }),
          modelSelection,
        });

      const refused = yield* resolve("full-access").pipe(Effect.flip);
      assert.equal(refused._tag, "RuntimePolicyAboveCeilingError");
      assert.equal(
        refused.message,
        "Example Corp limits threads to Auto-accept edits. Switch this thread's mode to continue.",
      );
      const allowed = yield* resolve("auto-accept-edits");
      assert.equal(allowed.runtimeMode, "auto-accept-edits");
      assert.equal(allowed.maxRuntimeMode, "auto-accept-edits");
    }),
  );
});

it.layer(
  layerWithPolicy(undefined, undefined, () =>
    Effect.fail(new ProjectStore.ProjectStoreV2Error({ operation: "get", cause: "locked" })),
  ),
)("RuntimePolicyV2 when the project cannot be read", (it) => {
  it.effect("runs a worktree turn with the default project settings", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (worktreePath: string | null) =>
        policy.resolve({ thread: makeThread({ now, worktreePath }), modelSelection });

      const worktree = yield* resolve("/worktree");
      assert.equal(worktree.cwd, "/worktree");
      assert.isUndefined(worktree.leanClaudeStartup);
      const unresolved = yield* resolve(null).pipe(Effect.flip);
      assert.equal(unresolved._tag, "RuntimePolicyResolveError");
    }),
  );
});
