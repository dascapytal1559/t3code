import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const linked = vi.hoisted(() => ({ threads: [] as ReadonlyArray<object> }));

vi.mock("@react-navigation/native", () => ({
  StackActions: {},
  useNavigation: () => ({}),
  useNavigationState: () => true,
  useRoute: () => ({ key: "route" }),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../lib/composerContext", () => ({}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "id" }));
vi.mock("../../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return { appAtomRegistry: AtomRegistry.make() };
});
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("../threads/thread-inspector-navigation", () => ({ useOpenThread: () => vi.fn() }));
vi.mock("../../state/pull-requests", () => ({ composerPullRequests: {} }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: { threads: linked.threads } }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/use-composer-drafts", () => ({}));
vi.mock("./usePullRequestConnected", () => ({ usePullRequestConnected: () => true }));
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  const shells = [
    { environmentId: "env", id: "worker", archivedAt: null, crewOf: "mate" },
    { environmentId: "env", id: "mate", archivedAt: null, coordinator: true },
    { environmentId: "env", id: "plain", archivedAt: null },
  ];
  return {
    environmentThreadShells: {
      threadShellsAtom: Atom.make(shells),
      hiddenThreadKeysAtom: Atom.make(new Set()),
      anyEnvironmentHidingAtom: Atom.make(false),
      environmentThreadRefsAtom: () => Atom.make([]),
    },
  };
});

import { usePullRequestAgentActions } from "./usePullRequestAgentActions";
import { pullRequestAgentThread } from "@t3tools/client-runtime/pull-request-agent-tasks";

const thread = (id: string) => ({
  id: ThreadId.make(id),
  projectId: ProjectId.make("project"),
  title: id,
  archivedAt: null,
});

function agentFor(ids: ReadonlyArray<string>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  linked.threads = ids.map(thread);
  let agent: ReturnType<typeof usePullRequestAgentActions> | undefined;
  const params = {
    environmentId: EnvironmentId.make("env"),
    projectId: "project",
    repository: "org/repo",
    number: "1",
  } as never;
  function Probe() {
    agent = usePullRequestAgentActions(params, null);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  act(() => root.unmount());
  return agent!;
}

it.each([
  { ids: ["worker"], target: undefined },
  { ids: [], target: undefined },
  { ids: ["plain"], target: "plain" },
  { ids: ["worker", "plain"], target: "plain" },
])("PR agent tasks on $ids go to $target, never to a FirstMate worker", ({ ids, target }) => {
  const agent = agentFor(ids);

  expect(pullRequestAgentThread(agent.threads)?.id).toBe(target);
  expect(agent.threadActions("feedback").map(({ id }) => id)).toEqual([
    "feedback:new",
    ...(target === undefined ? [] : [`feedback:${target}`]),
  ]);
  expect(agent.chooseThread).toBe(false);
});
