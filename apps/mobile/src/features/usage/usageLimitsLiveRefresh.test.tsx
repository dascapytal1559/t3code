import { RegistryContext } from "@effect/atom-react";
import {
  LIMITS_LIVE_REFRESH_INTERVAL_MS,
  environmentIdsKey,
} from "@t3tools/client-runtime/state/usage";
import { EnvironmentId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const requests = vi.hoisted(() => [] as string[]);
vi.mock("../../state/server", async () => {
  const Effect = await import("effect/Effect");
  return {
    serverEnvironment: {
      refreshProviders: {
        label: "refresh providers",
        run: (_registry: unknown, input: { readonly environmentId: string }) =>
          Effect.sync(() => {
            requests.push(input.environmentId);
          }),
      },
    },
  };
});

import { useLimitsLiveRefresh } from "./usageLimitsRefresh";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function Probe(props: { readonly ids: string; readonly shown: boolean }) {
  useLimitsLiveRefresh(props.ids, props.shown);
  return null;
}

function mount(ids: readonly string[]) {
  const registry = AtomRegistry.make();
  const root = createRoot(document.createElement("div"));
  const key = environmentIdsKey(ids.map((id) => EnvironmentId.make(id)));
  const show = (shown: boolean) =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Probe ids={key} shown={shown} />
        </RegistryContext.Provider>,
      ),
    );
  return { show, [Symbol.dispose]: () => act(() => root.unmount()) };
}

const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: 0 });
  requests.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

it("reads on show and on each interval while shown, and stops when hidden", async () => {
  using view = mount(["live-interval"]);
  await view.show(true);
  expect(requests).toEqual(["live-interval"]);

  await advance(LIMITS_LIVE_REFRESH_INTERVAL_MS);
  expect(requests).toHaveLength(2);

  await view.show(false);
  await advance(3 * LIMITS_LIVE_REFRESH_INTERVAL_MS);
  expect(requests).toHaveLength(2);
});

it("reads at once when the app returns from the background, unless it read moments ago", async () => {
  using view = mount(["live-resume"]);
  await view.show(true);
  expect(requests).toHaveLength(1);

  // A quick trip to another app reuses the reading.
  await view.show(false);
  await advance(60_000);
  await view.show(true);
  expect(requests).toHaveLength(1);

  // Back after a long time: the reading is refreshed without waiting for the interval.
  await view.show(false);
  await advance(60 * 60_000);
  await view.show(true);
  expect(requests).toHaveLength(2);
});

it("keeps an environment id containing a comma as one environment", async () => {
  using view = mount(["lab,west"]);
  await view.show(true);
  expect(requests).toEqual(["lab,west"]);
});
