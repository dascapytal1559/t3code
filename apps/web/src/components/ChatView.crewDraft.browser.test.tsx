import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; keep it out of the test.
import "~/components/ChatView";
import { resolveExistingSnapShotTarget } from "~/components/desktop/SnapShotCoordinator";
import { useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import { useSidebarPendingFileDropStore } from "~/sidebarPendingFileDropStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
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

await page.viewport(1400, 900);

it("nothing outside a FirstMate worker's thread fills its hidden composer draft", async () => {
  const coordinator = threadWithHistory("draft-coordinator", 1);
  const crew = { ...threadWithHistory("draft-crew", 1), crewOf: coordinator.id };
  const plain = threadWithHistory("draft-plain", 1);
  using _environment = installFakeEnvironment([coordinator, crew, plain]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${plain.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const refOf = (threadId: ThreadId) => scopeThreadRef(ENVIRONMENT_ID, threadId);
  const promptOf = (threadId: ThreadId) =>
    useComposerDraftStore.getState().getComposerDraft(refOf(threadId))?.prompt ?? "";
  const openWithPrompt = async (threadId: ThreadId, prompt: string) => {
    await act(() => router.navigate({ href: `/${ENVIRONMENT_ID}/${threadId}?prompt=${prompt}` }));
    await expect.element(page.getByText(`Answer 0 for ${threadId}.`)).toBeVisible();
  };
  const dropFile = (threadId: ThreadId) => {
    const row = document.querySelector(`[data-thread-item="${ENVIRONMENT_ID}:${threadId}"]`);
    if (!row) throw new Error(`No sidebar row for ${threadId}`);
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["notes"], "notes.txt", { type: "text/plain" }));
    row.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  };
  const queuedDrops = vi.spyOn(useSidebarPendingFileDropStore.getState(), "queuePendingFileDrop");
  const attachBoard = page.getByRole("button", { name: "Attach board to chat" });

  await expect.element(page.getByText(`Answer 0 for ${plain.id}.`)).toBeVisible();
  await openWithPrompt(plain.id, "Check+this");
  await vi.waitFor(() => expect(promptOf(plain.id)).toBe("Check this"));
  await act(() => useRightPanelStore.getState().open(refOf(plain.id), "board"));
  await expect.element(attachBoard).toBeVisible();
  expect(resolveExistingSnapShotTarget(refOf(plain.id), refOf(plain.id))).toEqual(refOf(plain.id));

  await openWithPrompt(crew.id, "Check+that");
  await expect
    .element(page.getByText("so the prompt was not added", { exact: false }))
    .toBeVisible();
  expect(promptOf(crew.id)).toBe("");
  await act(() => useRightPanelStore.getState().open(refOf(crew.id), "board"));
  await expect.element(page.getByRole("button", { name: "Copy board" })).toBeVisible();
  await expect.element(attachBoard).not.toBeInTheDocument();
  expect(resolveExistingSnapShotTarget(refOf(crew.id), refOf(crew.id))).toBeNull();

  await act(() => dropFile(crew.id));
  expect(useSidebarPendingFileDropStore.getState().pending).toEqual([]);
  expect(queuedDrops).not.toHaveBeenCalled();
  expect(useComposerDraftStore.getState().getComposerDraft(refOf(crew.id))?.files ?? []).toEqual(
    [],
  );
});
