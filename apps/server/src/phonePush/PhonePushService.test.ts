// oxlint-disable effecttsgo/node-builtin-import -- A stand-in for Apple's HTTP/2 endpoint and a stand-in signing key.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp2 from "node:http2";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  AuthSettingsWriteScope,
  EnvironmentId,
  MessageId,
  type OrchestrationV2DomainEvent,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { SESSION_ROTATION_MESSAGE_PREFIX } from "../orchestration-v2/ColdClear.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PhonePushService from "./PhonePushService.ts";

const environmentId = EnvironmentId.make("environment-phone");
const albert = ThreadId.make("thread-albert");
const worker = ThreadId.make("thread-worker");
const PRODUCTION_TOKEN = "a".repeat(64);
const SANDBOX_TOKEN = "b".repeat(64);

interface ApnsRequest {
  readonly headers: NodeHttp2.IncomingHttpHeaders;
  readonly payload: {
    readonly aps: { readonly alert: { readonly title: string; readonly body: string } };
    readonly body?: { readonly deepLink: string };
  };
}

/** Answers every push with `answer(token)`, and hands each request to the test in order. */
const standInApple = (answer: (deviceToken: string) => number | "reset") =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<ApnsRequest>();
    const server = NodeHttp2.createServer();
    server.on("stream", (stream, headers) => {
      let text = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => (text += chunk));
      stream.on("end", () => {
        const status = answer(String(headers[":path"]).split("/").at(-1) ?? "");
        Queue.offerUnsafe(requests, { headers, payload: JSON.parse(text) });
        if (status === "reset") {
          stream.on("error", () => undefined);
          stream.close(NodeHttp2.constants.NGHTTP2_INTERNAL_ERROR);
          return;
        }
        stream.respond({ ":status": status });
        stream.end(status === 410 ? JSON.stringify({ reason: "Unregistered" }) : "");
      });
    });
    yield* Effect.acquireRelease(
      Effect.callback<void>((resume) => {
        server.listen(0, "127.0.0.1", () => resume(Effect.void));
      }),
      () => Effect.sync(() => server.close()),
    );
    const address = server.address();
    if (address === null || typeof address === "string") return yield* Effect.die("no port");
    return { origin: `http://127.0.0.1:${address.port}`, requests };
  });

const standInKey = () => {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "phone-push-"));
  const keyFilePath = NodePath.join(dir, "AuthKey_KEY1234567.p8");
  NodeFS.writeFileSync(keyFilePath, privateKey.export({ type: "pkcs8", format: "pem" }));
  const notAKey = NodePath.join(dir, "notes.p8");
  NodeFS.writeFileSync(notAKey, "not a key");
  return { keyFilePath, notAKey, publicKey };
};

const verifiesWith = (publicKey: NodeCrypto.KeyObject, authorization: unknown) => {
  const [header, claims, signature] = String(authorization).replace("bearer ", "").split(".");
  const valid = NodeCrypto.verify(
    "sha256",
    Buffer.from(`${header}.${claims}`),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature!, "base64url"),
  );
  return {
    valid,
    header: JSON.parse(Buffer.from(header!, "base64url").toString()),
    claims: JSON.parse(Buffer.from(claims!, "base64url").toString()),
  };
};

const runEvent = (
  threadId: ThreadId,
  run: { readonly id: string; readonly status: string; readonly userMessageId?: string },
) =>
  ({
    type: "run.updated",
    threadId,
    payload: {
      id: RunId.make(run.id),
      threadId,
      status: run.status,
      userMessageId: MessageId.make(run.userMessageId ?? `message-${run.id}`),
    },
  }) as unknown as OrchestrationV2DomainEvent;

const replyEvent = (
  threadId: ThreadId,
  runId: string,
  text: string,
  options?: { readonly phase?: string; readonly streaming?: boolean },
) =>
  ({
    type: "turn-item.updated",
    threadId,
    payload: {
      type: "assistant_message",
      threadId,
      runId: RunId.make(runId),
      status: "completed",
      streaming: options?.streaming ?? false,
      text,
      ...(options?.phase === undefined ? {} : { phase: options.phase }),
    },
  }) as unknown as OrchestrationV2DomainEvent;

/** The phone's own connection, a read-only one, and the desktop, which may change settings. */
const phoneSession = { sessionId: AuthSessionId.make("session-phone"), scopes: [] };
const readOnlySession = {
  sessionId: AuthSessionId.make("session-read-only"),
  scopes: [AuthOrchestrationReadScope],
};
const desktopSession = {
  sessionId: AuthSessionId.make("session-desktop"),
  scopes: [AuthSettingsWriteScope],
};

const makeServices = (input: {
  readonly origin: string;
  readonly events: Queue.Queue<OrchestrationV2DomainEvent>;
  readonly markedThreadIds: ReadonlyArray<ThreadId>;
  /** Sessions that can still connect; the test revokes one by deleting it and publishing. */
  readonly activeSessions?: Set<string>;
  readonly sessionChanges?: PubSub.PubSub<SessionStore.SessionCredentialChange>;
  readonly store?: Map<string, Uint8Array>;
  /** Runs after a read takes its snapshot of the store, before the reader gets it. */
  readonly onSecretRead?: (name: string) => Effect.Effect<void>;
}) => {
  const store = input.store ?? new Map<string, Uint8Array>();
  const activeSessions =
    input.activeSessions ??
    new Set([phoneSession, readOnlySession, desktopSession].map((s) => String(s.sessionId)));
  return Effect.all({
    phonePush: PhonePushService.make({ apnsOrigin: input.origin }),
    settings: ServerSettings.ServerSettingsService,
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        Layer.mock(ServerSecretStore.ServerSecretStore)({
          get: (name) =>
            Effect.suspend(() => {
              const value = Option.fromNullishOr(store.get(name));
              return (input.onSecretRead?.(name) ?? Effect.void).pipe(Effect.as(value));
            }),
          set: (name, value) => Effect.sync(() => void store.set(name, value)),
          remove: (name) => Effect.sync(() => void store.delete(name)),
        }),
        Layer.mock(SessionStore.SessionStore)({
          cookieName: "t3_session",
          legacyCookieName: undefined,
          listActive: () =>
            Effect.sync(() => [...activeSessions].map((sessionId) => ({ sessionId }) as never)),
          subscribeChanges: input.sessionChanges
            ? PubSub.subscribe(input.sessionChanges).pipe(Effect.map(Stream.fromSubscription))
            : Effect.succeed(Stream.never),
        }),
        ServerSettings.ServerSettingsService.layerTest({
          phoneAlertThreadIds: [...input.markedThreadIds],
        }),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(environmentId),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          streamDomainEvents: Stream.fromQueue(input.events),
          getThreadShell: (threadId) =>
            Effect.succeed({ title: threadId === albert ? "Albert" : "Worker" } as never),
          getAgentAwarenessSnapshot: () => Effect.succeed({ threads: [] } as never),
        }),
        Layer.mock(ProjectService.ProjectService)({}),
      ),
    ),
  );
};

const makeService = (input: Parameters<typeof makeServices>[0]) =>
  makeServices(input).pipe(Effect.map(({ phonePush }) => phonePush));

const device = (deviceId: string, pushToken: string, apsEnvironment: "production" | "sandbox") => ({
  deviceId,
  label: `${deviceId}'s iPhone`,
  bundleId: "capytal.phoneapps.t3fork",
  apsEnvironment,
  pushToken,
});

it.live("signs pushes with the saved key and sends them to every registered phone", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple((token) => (token === SANDBOX_TOKEN ? 410 : 200));
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const phonePush = yield* makeService({ origin: apple.origin, events, markedThreadIds: [] });
    const key = standInKey();

    assert.deepStrictEqual(
      yield* phonePush.registerDevice(
        device("phone", PRODUCTION_TOKEN, "production"),
        phoneSession,
      ),
      {
        keyConfigured: false,
      },
    );
    yield* phonePush.registerDevice(device("simulator", SANDBOX_TOKEN, "sandbox"), phoneSession);
    const noKey = yield* Effect.flip(phonePush.sendTest);
    assert.strictEqual(noKey.reason, "no-key");

    const badKey = yield* Effect.flip(
      phonePush.setKey({
        key: { keyId: "KEY1234567", teamId: "TEAM123456", keyFilePath: key.notAKey },
      }),
    );
    assert.strictEqual(badKey.reason, "bad-key");
    const status = yield* phonePush.setKey({
      key: { keyId: "KEY1234567", teamId: "TEAM123456", keyFilePath: key.keyFilePath },
    });
    assert.deepStrictEqual(status.key, { keyId: "KEY1234567", teamId: "TEAM123456" });

    const result = yield* phonePush.notify({ threadId: albert, title: "Albert", body: "Morning." });
    assert.strictEqual(result.delivered, 1);
    assert.deepStrictEqual(result.failures, [
      { device: "simulator's iPhone", reason: "Unregistered" },
    ]);

    const first = yield* Queue.take(apple.requests);
    const second = yield* Queue.take(apple.requests);
    const production = [first, second].find((request) =>
      String(request.headers[":path"]).endsWith(PRODUCTION_TOKEN),
    )!;
    assert.strictEqual(production.headers["apns-topic"], "capytal.phoneapps.t3fork");
    assert.strictEqual(production.headers["apns-push-type"], "alert");
    const token = verifiesWith(key.publicKey, production.headers.authorization);
    assert.isTrue(token.valid);
    assert.deepStrictEqual(token.header, { alg: "ES256", kid: "KEY1234567" });
    assert.strictEqual(token.claims.iss, "TEAM123456");
    assert.deepStrictEqual(production.payload.aps.alert, { title: "Albert", body: "Morning." });
    assert.strictEqual(production.payload.body?.deepLink, `/threads/${environmentId}/${albert}`);

    // Apple said the simulator's token is gone, so it was dropped.
    const after = yield* phonePush.status;
    assert.deepStrictEqual(
      after.devices.map((entry) => entry.deviceId),
      ["phone"],
    );
    yield* phonePush.setKey({ key: null });
    assert.isNull((yield* phonePush.status).key);
  }).pipe(Effect.scoped),
);

it.live("reports each phone's own answer when another phone's push fails", () =>
  Effect.gen(function* () {
    const BROKEN_TOKEN = "c".repeat(64);
    const apple = yield* standInApple((token) =>
      token === SANDBOX_TOKEN ? 410 : token === BROKEN_TOKEN ? "reset" : 200,
    );
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const phonePush = yield* makeService({ origin: apple.origin, events, markedThreadIds: [] });
    const key = standInKey();
    yield* phonePush.setKey({
      key: { keyId: "KEY1234567", teamId: "TEAM123456", keyFilePath: key.keyFilePath },
    });
    yield* phonePush.registerDevice(device("phone", PRODUCTION_TOKEN, "production"), phoneSession);
    yield* phonePush.registerDevice(device("gone", SANDBOX_TOKEN, "production"), phoneSession);
    yield* phonePush.registerDevice(device("broken", BROKEN_TOKEN, "production"), phoneSession);

    const result = yield* phonePush.sendTest;
    assert.strictEqual(result.delivered, 1);
    assert.deepStrictEqual(result.failures.map((failure) => failure.device).toSorted(), [
      "broken's iPhone",
      "gone's iPhone",
    ]);
    assert.deepStrictEqual(
      (yield* phonePush.status).devices.map((entry) => entry.deviceId),
      ["phone", "broken"],
    );
  }).pipe(Effect.scoped),
);

it.live("reads a damaged saved key once, until a new key replaces it", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const store = new Map([["phone-push-apns-key", new TextEncoder().encode("not json")]]);
    let keyReads = 0;
    const phonePush = yield* makeService({
      origin: apple.origin,
      events,
      markedThreadIds: [],
      store,
      onSecretRead: (name) =>
        Effect.sync(() => {
          if (name === "phone-push-apns-key") keyReads += 1;
        }),
    });

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const damaged = yield* Effect.flip(phonePush.status);
      assert.strictEqual(damaged.reason, "store");
    }
    assert.strictEqual(keyReads, 1);

    const key = standInKey();
    const status = yield* phonePush.setKey({
      key: { keyId: "KEY1234567", teamId: "TEAM123456", keyFilePath: key.keyFilePath },
    });
    assert.deepStrictEqual(status.key, { keyId: "KEY1234567", teamId: "TEAM123456" });
  }).pipe(Effect.scoped),
);

/** Holds the first read of `held` until released; `started` resolves once it has its snapshot. */
const holdFirstRead = (held: string) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let reads = 0;
    const onSecretRead = (name: string) =>
      name === held && ++reads === 1
        ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
        : Effect.void;
    return { started, release, onSecretRead };
  });

it.live("keeps a phone that registers while the phones are first being read", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const hold = yield* holdFirstRead("phone-push-devices");
    const phonePush = yield* makeService({
      origin: apple.origin,
      events,
      markedThreadIds: [],
      onSecretRead: hold.onSecretRead,
    });

    const firstLook = yield* Effect.forkChild(phonePush.status);
    yield* Deferred.await(hold.started);
    yield* phonePush.registerDevice(device("phone", PRODUCTION_TOKEN, "production"), phoneSession);
    yield* Deferred.succeed(hold.release, undefined);
    yield* Fiber.join(firstLook);

    yield* phonePush.registerDevice(device("simulator", SANDBOX_TOKEN, "sandbox"), phoneSession);
    assert.deepStrictEqual(
      (yield* phonePush.status).devices.map((entry) => entry.deviceId),
      ["phone", "simulator"],
    );
  }).pipe(Effect.scoped),
);

it.live("keeps a new key saved while the key is first being read", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const hold = yield* holdFirstRead("phone-push-apns-key");
    const phonePush = yield* makeService({
      origin: apple.origin,
      events,
      markedThreadIds: [],
      onSecretRead: hold.onSecretRead,
    });

    const firstLook = yield* Effect.forkChild(phonePush.status);
    yield* Deferred.await(hold.started);
    const key = standInKey();
    yield* phonePush.setKey({
      key: { keyId: "KEY1234567", teamId: "TEAM123456", keyFilePath: key.keyFilePath },
    });
    yield* Deferred.succeed(hold.release, undefined);
    yield* Fiber.join(firstLook);

    assert.deepStrictEqual((yield* phonePush.status).key, {
      keyId: "KEY1234567",
      teamId: "TEAM123456",
    });
  }).pipe(Effect.scoped),
);

it.live("pushes each reply of a marked thread when its run ends, and nothing else", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const phonePush = yield* makeService({
      origin: apple.origin,
      events,
      markedThreadIds: [albert],
    });
    const key = standInKey();
    yield* phonePush.setKey({
      key: { keyId: "KEY1234567", teamId: "TEAM123456", keyFilePath: key.keyFilePath },
    });
    yield* phonePush.registerDevice(device("phone", PRODUCTION_TOKEN, "production"), phoneSession);
    yield* phonePush.start();

    yield* Queue.offerAll(events, [
      // An unmarked thread's reply stays quiet.
      replyEvent(worker, "run-worker", "Done with the build."),
      runEvent(worker, { id: "run-worker", status: "completed" }),
      replyEvent(albert, "run-1", "Here is today's briefing."),
      // Narration and streaming text are not the reply.
      replyEvent(albert, "run-1", "Saving it to your notes.", { phase: "commentary" }),
      replyEvent(albert, "run-1", "Here is tomorrow", { streaming: true }),
      runEvent(albert, { id: "run-1", status: "running" }),
      runEvent(albert, { id: "run-1", status: "completed" }),
      // A repeated end of the same run pushes once.
      runEvent(albert, { id: "run-1", status: "completed" }),
      // T3's own new-session note is not his message.
      replyEvent(albert, "run-2", "Ready."),
      runEvent(albert, {
        id: "run-2",
        status: "completed",
        userMessageId: `${SESSION_ROTATION_MESSAGE_PREFIX}note`,
      }),
      runEvent(albert, { id: "run-3", status: "failed" }),
    ]);

    const briefing = yield* Queue.take(apple.requests);
    assert.deepStrictEqual(briefing.payload.aps.alert, {
      title: "Albert",
      body: "Here is today's briefing.",
    });
    const failure = yield* Queue.take(apple.requests);
    assert.deepStrictEqual(failure.payload.aps.alert, { title: "Albert", body: "The run failed." });
    assert.strictEqual(yield* Queue.size(apple.requests), 0);
  }).pipe(Effect.scoped),
);

it.live("a phone belongs to the session that registered it", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const phonePush = yield* makeService({ origin: apple.origin, events, markedThreadIds: [] });
    yield* phonePush.registerDevice(device("phone", PRODUCTION_TOKEN, "production"), phoneSession);

    // A read-only connection that learned the phone's id can neither remove it nor take its alerts.
    const removal = yield* Effect.flip(phonePush.unregisterDevice("phone", readOnlySession));
    assert.strictEqual(removal._tag, "EnvironmentAuthorizationError");
    const takeover = yield* Effect.flip(
      phonePush.registerDevice(device("phone", SANDBOX_TOKEN, "production"), readOnlySession),
    );
    assert.strictEqual(takeover._tag, "EnvironmentAuthorizationError");
    assert.deepStrictEqual(
      (yield* phonePush.status).devices.map((entry) => entry.deviceId),
      ["phone"],
    );

    // The same phone, proven by its push token, may register again from a new pairing.
    yield* phonePush.registerDevice(
      device("phone", PRODUCTION_TOKEN, "production"),
      readOnlySession,
    );
    // Settings → Phones may remove any phone.
    yield* phonePush.unregisterDevice("phone", desktopSession);
    assert.deepStrictEqual((yield* phonePush.status).devices, []);
  }).pipe(Effect.scoped),
);

it.live("revoking a phone's session stops its alerts", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const activeSessions = new Set([String(phoneSession.sessionId)]);
    const sessionChanges = yield* PubSub.unbounded<SessionStore.SessionCredentialChange>();
    const phonePush = yield* makeService({
      origin: apple.origin,
      events,
      markedThreadIds: [],
      activeSessions,
      sessionChanges,
    });
    const key = standInKey();
    yield* phonePush.setKey({
      key: { keyId: "KEY1234567", teamId: "TEAM123456", keyFilePath: key.keyFilePath },
    });
    yield* phonePush.registerDevice(device("phone", PRODUCTION_TOKEN, "production"), phoneSession);
    assert.strictEqual((yield* phonePush.sendTest).delivered, 1);
    yield* Queue.take(apple.requests);

    activeSessions.delete(String(phoneSession.sessionId));
    const noPhone = yield* Effect.flip(phonePush.sendTest);
    assert.strictEqual(noPhone.reason, "no-devices");
    assert.strictEqual(yield* Queue.size(apple.requests), 0);
    assert.deepStrictEqual((yield* phonePush.status).devices, []);
  }).pipe(Effect.scoped),
);

it.live("drops a phone from the list as soon as its session is revoked", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const sessionChanges = yield* PubSub.unbounded<SessionStore.SessionCredentialChange>();
    const phonePush = yield* makeService({
      origin: apple.origin,
      events,
      markedThreadIds: [],
      sessionChanges,
    });
    yield* phonePush.registerDevice(device("phone", PRODUCTION_TOKEN, "production"), phoneSession);
    const statuses = yield* Queue.unbounded<number>();
    yield* phonePush.statusChanges.pipe(
      Stream.runForEach((status) => Queue.offer(statuses, status.devices.length)),
      Effect.forkScoped,
    );
    assert.strictEqual(yield* Queue.take(statuses), 1);
    yield* phonePush.start();
    yield* PubSub.publish(sessionChanges, {
      type: "clientRemoved",
      sessionId: phoneSession.sessionId,
    });
    assert.strictEqual(yield* Queue.take(statuses), 0);
  }).pipe(Effect.scoped),
);

it.live("toggles from two clients at once each keep the other's thread", () =>
  Effect.gen(function* () {
    const apple = yield* standInApple(() => 200);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const { phonePush, settings } = yield* makeServices({
      origin: apple.origin,
      events,
      markedThreadIds: [albert],
    });
    yield* Effect.all(
      [
        phonePush.setThreadAlert({ threadId: worker, on: true }),
        phonePush.setThreadAlert({ threadId: albert, on: false }),
      ],
      { concurrency: "unbounded" },
    );
    assert.deepStrictEqual((yield* settings.getSettings).phoneAlertThreadIds, [worker]);
  }).pipe(Effect.scoped),
);
