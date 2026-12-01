import { createMemoryHistory } from "@tanstack/react-router";
import { NodeId, ProviderSessionId, RuntimeRequestId, type ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; keep it out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  emitThreadEvent,
  installFakeEnvironment,
  runningRun,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// Desktop-sized, so the sidebar shows beside the chat.
await page.viewport(1400, 900);

it("a FirstMate worker shows no composer: a box that sends to FirstMate, Stop and Resume, and its approvals", async () => {
  const coordinator = threadWithHistory("crew-coordinator", 1);
  const crew = { ...threadWithHistory("crew-member", 1), crewOf: coordinator.id };
  const plain = threadWithHistory("plain-thread", 1);
  using _environment = installFakeEnvironment([coordinator, crew, plain]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${crew.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const open = async (threadId: ThreadId) => {
    await act(() =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId },
      }),
    );
    await expect.element(page.getByText(`Answer 0 for ${threadId}.`)).toBeVisible();
  };
  const editor = page.getByTestId("composer-editor");
  const stop = page.getByRole("button", { name: "Stop", exact: true });

  await expect.element(page.getByText(`Answer 0 for ${crew.id}.`)).toBeVisible();
  await expect.element(editor).not.toBeInTheDocument();
  await expect.element(stop).not.toBeInTheDocument();

  // The worker's box sends its coordinator one message naming the worker; the worker gets none.
  const reply = page.getByRole("textbox", { name: "Reply to FirstMate about this thread" });
  await userEvent.fill(reply, "Go with green.");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().filter((command) => command.type === "message.dispatch"),
    ).toMatchObject([
      {
        threadId: coordinator.id,
        text: `**Reply · ${crew.title}**\nkept-thread: ${crew.id}\n\nGo with green.`,
        crewNote: { threadId: crew.id, kind: "reply" },
        dispatchMode: { type: "queue_after_active" },
      },
    ]),
  );

  // Every fixture has a branch, yet no card has a line naming its environment: the default card
  // is one line, and FirstMate's group puts nothing under its title.
  const cardText = (threadId: ThreadId) =>
    document.querySelector(`[data-thread-item="${ENVIRONMENT_ID}:${threadId}"]`)?.textContent;
  const environmentLabel = "Render scenarios";
  await vi.waitFor(() => expect(cardText(plain.id)).toContain(plain.title));
  expect(cardText(plain.id)).not.toContain(environmentLabel);
  expect(cardText(crew.id)).not.toContain(environmentLabel);
  expect(cardText(coordinator.id)).not.toContain(environmentLabel);

  const live = runningRun(crew.id, "crew-live", 2, "crew-live-user");
  await act(() => emitThreadEvent(crew.id, { type: "run.created", payload: live }));
  await expect.element(stop).toBeVisible();
  await expect.element(editor).not.toBeInTheDocument();

  const approval = (resolved: boolean) =>
    emitThreadEvent(crew.id, {
      type: "runtime-request.updated",
      payload: {
        id: RuntimeRequestId.make("crew-approval"),
        nodeId: NodeId.make("crew-node"),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: resolved ? "resolved" : "pending",
        responseCapability: {
          type: "live",
          providerSessionId: ProviderSessionId.make("crew-session"),
        },
        createdAt: live.requestedAt,
        resolvedAt: resolved ? live.requestedAt : null,
      },
    });
  // An approval brings the box back, since its feedback goes through it.
  await userEvent.fill(reply, "Unsent draft.");
  await act(() => approval(false));
  await expect.element(page.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  await expect.element(editor).toBeVisible();
  await expect.element(reply).not.toBeInTheDocument();

  await act(async () => {
    await approval(true);
    await emitThreadEvent(crew.id, {
      type: "run.updated",
      payload: { ...live, status: "completed", completedAt: live.requestedAt },
    });
  });
  await expect.element(editor).not.toBeInTheDocument();
  await expect.element(stop).not.toBeInTheDocument();
  await expect.element(reply).toHaveValue("Unsent draft.");

  // After a Stop the server holds the queue; Resume is the way back, and the box stays hidden.
  const resume = page.getByRole("button", { name: "Resume", exact: true });
  await expect.element(resume).not.toBeInTheDocument();
  const held = runningRun(crew.id, "crew-held", 3, "crew-held-user");
  await act(() =>
    emitThreadEvent(crew.id, {
      type: "run.created",
      payload: { ...held, status: "queued", queueHeld: true, startedAt: null },
    }),
  );
  await expect.element(resume).toBeVisible();
  await expect.element(stop).not.toBeInTheDocument();
  await expect.element(editor).not.toBeInTheDocument();

  // An edit needs the hidden composer, so the worker's queue offers every action but Edit.
  const editQueued = page.getByRole("button", { name: "Edit queued message", exact: true });
  const stashQueued = page.getByRole("button", { name: "Stash queued message", exact: true });
  const removeQueued = page.getByRole("button", { name: "Remove queued message", exact: true });
  await expect.element(stashQueued).toBeEnabled();
  await expect.element(removeQueued).toBeEnabled();
  await expect.element(editQueued).not.toBeInTheDocument();

  // FirstMate's own thread and an ordinary thread keep their composer.
  for (const other of [coordinator.id, plain.id]) {
    await open(other);
    await expect.element(editor).toHaveAttribute("contenteditable", "true");
  }
  await act(() =>
    emitThreadEvent(plain.id, {
      type: "run.created",
      payload: {
        ...runningRun(plain.id, "plain-held", 2, "plain-held-user"),
        status: "queued",
        queueHeld: true,
        startedAt: null,
      },
    }),
  );
  await expect.element(editQueued).toBeEnabled();
});
