import type { NavigationState } from "@react-navigation/native";
import type { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({
  alerts: [] as string[],
  drafts: new Map<string, string>(),
  root: undefined as unknown,
  serverThreadId: null as string | null,
}));

vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: () => ({}), push: () => ({}) },
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string) => fixture.alerts.push(title),
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({}));
vi.mock("../../lib/rootNavigation", () => ({
  rootNavigationRef: { getRootState: () => fixture.root, dispatch: () => {} },
}));
vi.mock("../../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return { appAtomRegistry: AtomRegistry.make() };
});
vi.mock("../../state/threads", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const pullRequests = [
    {
      host: "github.com",
      repository: "acme/web",
      number: 7,
      url: "https://github.com/acme/web/pull/7",
      source: "manual",
      linkedAt: "2026-01-01T00:00:00.000Z",
      snapshot: null,
      stack: null,
    },
  ];
  const shell = (id: string, fields: object) => ({
    environmentId: "env",
    id,
    projectId: "project",
    archivedAt: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...fields,
  });
  const mate = shell("mate", { coordinator: true });
  const worker = shell("worker", { crewOf: "mate" });
  const plain = shell("plain", {});
  const shells = Atom.make<ReadonlyArray<object>>([]);
  return {
    environmentThreadShells: {
      threadShellsAtom: shells,
      threadShellAtom: (ref: { threadId: string }) =>
        Atom.make(() => [mate, worker, plain].find(({ id }) => id === ref.threadId) ?? null),
    },
    environmentThreads: {
      stateAtom: () => Atom.make(AsyncResult.success({ data: Option.none() })),
    },
    fixtureShells: shells,
    fixtureThreads: { mate, worker, plain },
    fixturePullRequests: pullRequests,
  };
});
vi.mock("../../state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentProjects: {
      projectsAtom: Atom.make([
        {
          environmentId: "env",
          id: "project",
          repositoryIdentity: {
            canonicalKey: "github.com/acme/web",
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "https://github.com/acme/web",
            },
          },
        },
      ]),
    },
    projectEnvironment: {},
  };
});
vi.mock("../../state/pull-requests", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    composerPullRequests: {
      linkedThreadsUncached: () =>
        Atom.make(
          AsyncResult.success({ threads: [{ id: fixture.serverThreadId, archivedAt: null }] }),
        ),
    },
  };
});
vi.mock("../../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentServerConfigsAtom: Atom.make(new Map()) };
});
vi.mock("../../state/shell", async () => {
  const { Atom } = await import("effect/reactivity");
  const live = Atom.make("live");
  return { environmentShell: { statusAtom: () => live } };
});
vi.mock("../../state/workspace", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    workspaceConnections: {
      environmentsAtom: Atom.make([{ environmentId: "env", connectionState: "connected" }]),
    },
    workspaceStateAtom: Atom.make({
      isLoadingConnections: false,
      hasPendingShellSnapshot: false,
      connectingEnvironments: [],
    }),
  };
});
vi.mock("../../state/use-composer-drafts", () => ({
  createNewTaskDraft: () => "new-task",
  getComposerDraftSnapshot: (key: string) => ({
    text: fixture.drafts.get(key) ?? "",
    attachments: [],
  }),
  replaceComposerDraftAttachments: () => {},
  setComposerDraftText: (key: string, text: string) => fixture.drafts.set(key, text),
  updateComposerDraftSettings: () => {},
  waitForComposerDraftsLoaded: async () => {},
}));

const { appAtomRegistry } = await import("../../state/atom-registry");
const { fixturePullRequests, fixtureShells, fixtureThreads } =
  (await import("../../state/threads")) as unknown as {
    fixtureShells: Atom.Writable<ReadonlyArray<object>>;
    fixtureThreads: Record<"mate" | "worker" | "plain", object & { readonly id: string }>;
    fixturePullRequests: ReadonlyArray<object>;
  };
const { resolvePendingNewTaskPromptLink, takeNewTaskPromptLink } =
  await import("./newTaskPromptLink");
const { resolvePendingThreadPromptLink, takeThreadPromptLink } = await import("./threadPromptLink");

function stack(name: string, params: object): NavigationState {
  return {
    key: "root",
    index: 0,
    routeNames: [name],
    routes: [{ key: "route", name, params }],
    stale: false,
    type: "stack",
  };
}

const paths = {
  "a thread link": (threadId: string) => {
    const params = { environmentId: "env", threadId };
    takeThreadPromptLink({ routes: [{ name: "Thread", params: { ...params, prompt: "Fix" } }] });
    fixture.root = stack("Thread", params);
    resolvePendingThreadPromptLink(fixture.root as NavigationState);
  },
  "a PR link to a listed thread": (threadId: string) => {
    appAtomRegistry.set(
      fixtureShells,
      Object.values(fixtureThreads).map((thread) =>
        thread.id === threadId ? { ...thread, pullRequests: fixturePullRequests } : thread,
      ),
    );
    openPullRequestLink();
  },
  "a PR link the server resolves": (threadId: string) => {
    fixture.serverThreadId = threadId;
    openPullRequestLink();
  },
};

function openPullRequestLink() {
  const params = { pr: "https://github.com/acme/web/pull/7", prompt: "Fix" };
  takeNewTaskPromptLink({ routes: [{ name: "NewTaskProject", params }] });
  fixture.root = stack("NewTaskProject", {});
  resolvePendingNewTaskPromptLink(fixture.root as NavigationState);
}

it.each(
  Object.entries(paths).flatMap(([path, open]) => [
    { path, open, threadId: "plain", alert: "Prompt from a link", draft: "Fix" },
    { path, open, threadId: "worker", alert: "Could not open link", draft: undefined },
  ]),
)("$path to $threadId leaves its draft $draft", async ({ open, threadId, alert, draft }) => {
  fixture.alerts.length = 0;
  fixture.drafts.clear();
  appAtomRegistry.set(fixtureShells, Object.values(fixtureThreads));

  open(threadId);

  await vi.waitFor(() => expect(fixture.alerts).toEqual([alert]));
  expect([...fixture.drafts]).toEqual(draft === undefined ? [] : [[`env:${threadId}`, draft]]);
});
