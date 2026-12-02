import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; keep it out of the test.
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  isThreadSubscribed,
  releaseShellSnapshot,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { act, render } from "../../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

await page.viewport(1400, 900);

it("a prompt link opened cold on a FirstMate worker's thread waits for the thread list", async () => {
  const coordinator = threadWithHistory("cold-coordinator", 1);
  const crew = { ...threadWithHistory("cold-crew", 1), crewOf: coordinator.id };
  using _environment = installFakeEnvironment([coordinator, crew], { holdShellSnapshot: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${crew.id}?prompt=Check+that`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const crewPrompt = () =>
    useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(ENVIRONMENT_ID, crew.id))
      ?.prompt ?? "";

  // The route has mounted and loads the thread before the list says it is a worker.
  await vi.waitFor(() => expect(isThreadSubscribed(crew.id)).toBe(true));
  expect(crewPrompt()).toBe("");
  expect(router.state.location.searchStr).toContain("prompt=");

  await act(releaseShellSnapshot);
  await expect
    .element(page.getByText("so the prompt was not added", { exact: false }))
    .toBeVisible();
  expect(crewPrompt()).toBe("");
  await vi.waitFor(() => expect(router.state.location.searchStr).not.toContain("prompt="));
});
