import { RegistryContext } from "@effect/atom-react";
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  PrimaryConnectionTarget,
  type ConnectionCatalogEntry,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import type { RpcSession } from "@t3tools/client-runtime/rpc";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import {
  EnvironmentId,
  ThreadId,
  WS_METHODS,
  type OrchestrationV2ThreadProjection,
  type RestartRequestState,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "@effect/vitest";
import { afterEach, vi } from "vite-plus/test";

// Only the transport is stand-in: the restart request arrives over its real subscription atom,
// and the held messages come from the real queue derivation of a thread projection.
type Children = { readonly children?: ReactNode };

const fixture = vi.hoisted(() => ({
  environment: undefined as unknown,
  threadState: undefined as unknown,
}));

vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Platform: { OS: "ios", select: (options: { ios?: unknown }) => options.ios },
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <p>{children}</p>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string }) => <button type="button">{props.label}</button>,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../connection/runtime", async () => {
  const { Atom } = await import("effect/reactivity");
  const Layer = await import("effect/Layer");
  const { EnvironmentRegistry } = await import("@t3tools/client-runtime/connection");
  return {
    connectionAtomRuntime: Atom.runtime(
      Layer.suspend(() =>
        Layer.succeed(
          EnvironmentRegistry.EnvironmentRegistry,
          fixture.environment as EnvironmentRegistry.EnvironmentRegistry["Service"],
        ),
      ),
    ),
  };
});
vi.mock("../../state/threads", async () => {
  const { createEnvironmentThreadDetailAtoms } =
    await import("@t3tools/client-runtime/state/threads");
  return {
    environmentThreadDetails: createEnvironmentThreadDetailAtoms(
      () => fixture.threadState as never,
    ),
  };
});

import { RestartPendingNotice } from "./RestartPendingNotice";

const environmentId = EnvironmentId.make("restart-environment");
const threadId = ThreadId.make("restart-thread");

function queued(id: string, ordinal: number, hold: "restart" | "stop" | "none", text: string) {
  return {
    run: {
      id,
      ordinal,
      status: "queued",
      userMessageId: `message-${id}`,
      queuePosition: ordinal,
      ...(hold === "none" ? {} : { queueHeld: true }),
      ...(hold === "restart" ? { restartHold: true } : {}),
    },
    message: { id: `message-${id}`, role: "user", text, attachments: [] },
  };
}

function projection(entries: ReadonlyArray<ReturnType<typeof queued>>) {
  return {
    thread: { id: threadId, activeProviderThreadId: null },
    runs: entries.map(({ run }) => run),
    messages: entries.map(({ message }) => message),
    providerThreads: [],
    providerSessions: [],
    providerTurns: [],
    turnItems: [],
    visibleTurnItems: [],
  } as unknown as OrchestrationV2ThreadProjection;
}

const threadState = (value: OrchestrationV2ThreadProjection) =>
  AsyncResult.success({ ...EMPTY_ENVIRONMENT_THREAD_STATE, data: Option.some(value) });

const setup = Effect.fn("TestRestartPendingNotice.setup")(function* () {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const restarts = yield* PubSub.unbounded<RestartRequestState>({ replay: 1 });
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: "Restart environment",
    httpBaseUrl: "https://restart.test",
    wsBaseUrl: "wss://restart.test",
  });
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target,
    state: yield* SubscriptionRef.make<SupervisorConnectionState>({
      ...AVAILABLE_CONNECTION_STATE,
      phase: "connected",
      desired: true,
      network: "online",
      attempt: 1,
      generation: 1,
    }),
    session: yield* SubscriptionRef.make(
      Option.some({
        client: {
          [WS_METHODS.subscribeRestartRequest]: () => Stream.fromPubSub(restarts),
        },
        ready: Effect.void,
      } as unknown as RpcSession),
    ),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  fixture.environment = {
    entries: yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(
      new Map(),
    ),
    run: (_id, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_id, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    stateChanges: () => SubscriptionRef.changes(supervisor.state),
  } satisfies Pick<
    EnvironmentRegistry.EnvironmentRegistry["Service"],
    "entries" | "run" | "followStream" | "stateChanges"
  >;
  // The thread screen keeps its thread's state subscribed, so the stand-in stays alive too.
  const threadAtom = Atom.make(threadState(projection([]))).pipe(Atom.keepAlive);
  fixture.threadState = threadAtom;

  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  yield* Effect.promise(() =>
    act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <RestartPendingNotice environmentId={environmentId} threadId={threadId} />
        </RegistryContext>,
      ),
    ),
  );
  return {
    lines: () => [...container.querySelectorAll("p")].map((line) => line.textContent),
    async publish(state: RestartRequestState) {
      await act(async () => {
        PubSub.publishUnsafe(restarts, state);
      });
    },
    async queue(entries: ReadonlyArray<ReturnType<typeof queued>>) {
      await act(async () => registry.set(threadAtom, threadState(projection(entries))));
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
    },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.effect(
  "lists the thread's messages that send after the restart, from the server's request and queue",
  () =>
    Effect.gen(function* () {
      using notice = yield* setup();
      yield* Effect.promise(async () => {
        expect(notice.lines()).toEqual([]);

        await notice.queue([
          queued("held", 1, "restart", "Ship the build"),
          queued("stopped", 2, "stop", "Held by Stop"),
          queued("behind", 3, "none", "Then run lint"),
        ]);
        expect(notice.lines()).toEqual([]);

        await notice.publish({
          request: {
            reason: "install build 0.1.8",
            requestedBy: "FirstMate",
            requestedAt: "2026-12-04T00:00:00.000Z",
          },
        } as RestartRequestState);
        expect(notice.lines()).toEqual([
          "T3 will restart when running turns finish",
          "install build 0.1.8. New messages queue and send after the restart.",
          "2 messages wait for the restart",
          "Ship the build",
          "Then run lint",
        ]);

        await notice.queue(
          ["one", "two", "three", "four", "five"].map((text, index) =>
            queued(text, index + 1, "restart", `Message ${text}`),
          ),
        );
        expect(notice.lines().slice(2)).toEqual([
          "5 messages wait for the restart",
          "Message one",
          "Message two",
          "Message three",
          "and 2 more",
        ]);

        await notice.publish({ request: null });
        expect(notice.lines()).toEqual([]);
      });
    }),
);
