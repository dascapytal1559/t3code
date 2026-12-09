import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type OrchestrationV2ServerCommand,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as KnownWorkspaces from "../../../workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "../../../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../../../workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "../../../workspace/WorkspacePaths.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as PanelHandlers from "./handlers.ts";
import { PanelToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:panel");
const callerId = ThreadId.make("thread:panel-caller");
const otherId = ThreadId.make("thread:panel-other");

const layerWorkspaceFileSystem = WorkspaceFileSystem.layer.pipe(
  Layer.provide(Layer.mock(KnownWorkspaces.KnownWorkspaces)({ assertContains: () => Effect.void })),
  Layer.provide(WorkspacePaths.layer),
  Layer.provide(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
  Layer.provideMerge(
    ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-panel-open-file-" }),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layerWorkspaceFileSystem, { excludeTestServices: true })("t3_panel_open_file", (it) => {
  it.effect("holds a file on the thread, clears it, and refuses what a link could not open", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-panel-workspace-" });
      const report = path.join(cwd, "data", "morning", "2026-12-07.md");
      yield* fileSystem.makeDirectory(path.dirname(report), { recursive: true });
      yield* fileSystem.writeFileString(report, "# Morning\n");
      yield* fileSystem.makeDirectory(config.secretsDir, { recursive: true });
      const secret = path.join(config.secretsDir, "panel-test.bin");
      yield* fileSystem.writeFileString(secret, "secret\n");
      const locked = path.join(cwd, "locked.md");
      yield* fileSystem.writeFileString(locked, "# Locked\n");
      yield* fileSystem.chmod(locked, 0o000);
      const dotEnv = path.join(cwd, ".env");
      yield* fileSystem.writeFileString(dotEnv, "TOKEN=1\n");
      const sshConfig = path.join(cwd, ".ssh", "config");
      yield* fileSystem.makeDirectory(path.dirname(sshConfig));
      yield* fileSystem.writeFileString(sshConfig, "Host example\n");

      const dispatched: Array<OrchestrationV2ServerCommand> = [];
      const shell = (id: ThreadId) => ({ ...liveThreadShell(id), worktreePath: cwd });
      const dependencies = Layer.mergeAll(
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId,
          requestNamespace: "provider:panel",
          thread: {
            threadId: callerId,
            providerSessionId: "provider:panel",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(shell(id)),
          dispatch: (command) =>
            Effect.sync(() => {
              dispatched.push(command);
              return { sequence: dispatched.length, storedEvents: [] };
            }),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
      );

      yield* Effect.gen(function* () {
        const toolkit = yield* PanelToolkit;
        const call = (params: Parameters<typeof toolkit.handle<"t3_panel_open_file">>[1]) =>
          toolkit.handle("t3_panel_open_file", params).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
          );

        expect(yield* call({ path: report })).toEqual({ threadId: callerId, path: report });
        expect(yield* call({ threadId: otherId, path: report })).toEqual({
          threadId: otherId,
          path: report,
        });
        expect(yield* call({ path: null })).toEqual({ threadId: callerId, path: null });

        expect(yield* call({ path: "data/morning/2026-12-07.md" })).toMatchObject({
          code: "invalid_request",
          message: "Pass an absolute path, not `data/morning/2026-12-07.md`.",
        });
        const cannotOpen = (target: string) => ({
          code: "invalid_request",
          message: `T3 Code cannot open \`${target}\` in the side panel.`,
        });
        const missing = path.join(cwd, "data", "morning", "2026-12-08.md");
        expect(yield* call({ path: missing })).toMatchObject(cannotOpen(missing));
        expect(yield* call({ path: path.dirname(report) })).toMatchObject(
          cannotOpen(path.dirname(report)),
        );
        // Windows has no unreadable mode, and root reads anything.
        if (HostProcess.Platform.defaultValue() !== "win32" && process.getuid?.() !== 0) {
          expect(yield* call({ path: locked })).toMatchObject(cannotOpen(locked));
        }
        expect(yield* call({ path: secret })).toMatchObject(cannotOpen(secret));
        expect(yield* call({ path: dotEnv })).toMatchObject(cannotOpen(dotEnv));
        expect(yield* call({ path: sshConfig })).toMatchObject(cannotOpen(sshConfig));
      }).pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(PanelHandlers.layer).pipe(
            Layer.provideMerge(dependencies),
          ),
        ),
      );

      expect(
        dispatched.map((command) =>
          command.type === "thread.metadata.update"
            ? { threadId: command.threadId, panelFile: command.panelFile }
            : command.type,
        ),
      ).toEqual([
        { threadId: callerId, panelFile: report },
        { threadId: otherId, panelFile: report },
        { threadId: callerId, panelFile: null },
      ]);
    }),
  );
});
