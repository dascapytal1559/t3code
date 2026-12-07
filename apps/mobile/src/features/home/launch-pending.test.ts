import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { Atom, AtomRegistry } from "effect/reactivity";

import { projectWorkspaceState, type WorkspaceEnvironment } from "../../state/workspaceModel";

const fixture = vi.hoisted(() => ({ atoms: {} as Record<string, unknown> }));

vi.mock("../../state/workspace", async () => {
  const { Atom } = await import("effect/reactivity");
  const workspaceStateAtom = Atom.make<unknown>(null);
  fixture.atoms.workspace = workspaceStateAtom;
  return { workspaceStateAtom };
});
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  const steadyShellsHoldingAtom = Atom.make(false);
  fixture.atoms.holding = steadyShellsHoldingAtom;
  return { steadyShellsHoldingAtom };
});

const { threadListSettledAtom } = await import("./launch-pending");

function environment(
  id: string,
  connectionState: EnvironmentConnectionPhase,
): WorkspaceEnvironment {
  return {
    environmentId: EnvironmentId.make(id),
    environmentLabel: id,
    displayUrl: `https://${id}.example.test`,
    isRelayManaged: false,
    isEnabled: true,
    isPinned: false,
    connectionState,
    connectionError: connectionState === "reconnecting" ? "Connection failed." : null,
    connectionErrorTraceId: null,
  };
}

function settledWith(
  environments: ReadonlyArray<WorkspaceEnvironment>,
  options: { readonly hasSyncingConnectedEnvironment?: boolean } = {},
) {
  const registry = AtomRegistry.make();
  registry.set(
    fixture.atoms.workspace as Atom.Writable<unknown>,
    projectWorkspaceState({
      isReady: true,
      networkStatus: "online",
      environments,
      shellSummary: { hasSnapshot: true, hasSynchronizingShell: false, firstError: null },
      hasSyncingConnectedEnvironment: options.hasSyncingConnectedEnvironment ?? false,
    }),
  );
  return registry.get(threadListSettledAtom);
}

describe("threadListSettledAtom", () => {
  it("settles while a saved environment keeps retrying after a failure", () => {
    expect(
      settledWith([environment("laptop", "reconnecting"), environment("desk", "connected")]),
    ).toBe(true);
  });

  it("waits for an environment on its first connection attempt", () => {
    expect(settledWith([environment("desk", "connecting")])).toBe(false);
  });

  it("waits for a connected environment that is still syncing", () => {
    expect(
      settledWith([environment("desk", "connected")], { hasSyncingConnectedEnvironment: true }),
    ).toBe(false);
  });
});
