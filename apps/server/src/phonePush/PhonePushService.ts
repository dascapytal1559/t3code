import {
  type AuthSessionId,
  EnvironmentAuthorizationError,
  AuthSettingsWriteScope,
  type OrchestrationV2DomainEvent,
  PhonePushDeviceRegistration,
  PhonePushError,
  type PhonePushRegisterResult,
  type PhonePushSendResult,
  type PhonePushSetKeyInput,
  type PhonePushStatus,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  type AgentAwarenessPhase,
  isTopLevelThread,
  projectThreadAwarenessV2,
} from "@t3tools/shared/agentAwareness";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { isSessionRotationMessage } from "../orchestration-v2/ColdClear.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { expandHomePath } from "../os-jank.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  APNS_ORIGINS,
  type ApnsAlert,
  type ApnsKey,
  type ApnsResponse,
  apnsAlertPayload,
  apnsDeviceGone,
  makeProviderTokenCache,
  parseApnsPrivateKey,
  sendApnsAlerts,
} from "./apns.ts";
import { completedReplyText, phaseAlert, runEndAlert } from "./phoneAlerts.ts";

/**
 * Fork: pushes to the user's phones straight from this server, signed with an APNs key from the
 * user's own Apple team. Upstream sends through T3 Connect's relay, which signs with upstream's
 * team key and so can never reach the fork's app. See fork/README.md, "Phone notifications".
 */
export class PhonePushService extends Context.Service<
  PhonePushService,
  {
    readonly registerDevice: (
      device: PhonePushDeviceRegistration,
      caller: PhonePushCaller,
    ) => Effect.Effect<PhonePushRegisterResult, PhonePushError | EnvironmentAuthorizationError>;
    readonly unregisterDevice: (
      deviceId: string,
      caller: PhonePushCaller,
    ) => Effect.Effect<void, PhonePushError | EnvironmentAuthorizationError>;
    /** Marks or unmarks one thread on the latest settings, so a toggle from another client is kept. */
    readonly setThreadAlert: (input: {
      readonly threadId: ThreadId;
      readonly on: boolean;
    }) => Effect.Effect<void, PhonePushError>;
    readonly status: Effect.Effect<PhonePushStatus, PhonePushError>;
    /** The status now, then again after every change to the key or the phones. */
    readonly statusChanges: Stream.Stream<PhonePushStatus, PhonePushError>;
    readonly setKey: (
      input: PhonePushSetKeyInput,
    ) => Effect.Effect<PhonePushStatus, PhonePushError>;
    /** Pushes one alert to every registered phone; a tap opens `threadId`. */
    readonly notify: (input: {
      readonly threadId: ThreadId;
      readonly title: string;
      readonly body: string;
    }) => Effect.Effect<PhonePushSendResult, PhonePushError>;
    /** Proves the key and the phones: a push that opens no thread. */
    readonly sendTest: Effect.Effect<PhonePushSendResult, PhonePushError>;
    /** Pushes the marked threads' replies and, when the setting is on, every thread's state alerts. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/phonePush/PhonePushService") {}

/**
 * Who asks to add or remove a phone. A phone belongs to the session that registered it: only that
 * session, or one that may change settings, can replace or remove it, and revoking the session
 * stops its pushes.
 */
export interface PhonePushCaller {
  readonly sessionId: AuthSessionId;
  readonly scopes: ReadonlyArray<string>;
}

const managesPhones = (caller: PhonePushCaller) => caller.scopes.includes(AuthSettingsWriteScope);

const notYourPhone = () =>
  new EnvironmentAuthorizationError({
    message: "This phone was registered by another connection.",
    requiredScope: AuthSettingsWriteScope,
  });

const KEY_SECRET = "phone-push-apns-key";
const DEVICES_SECRET = "phone-push-devices";

const StoredKey = Schema.Struct({
  keyId: Schema.String,
  teamId: Schema.String,
  privateKeyPem: Schema.String,
});
const StoredDevice = Schema.Struct({
  ...PhonePushDeviceRegistration.fields,
  sessionId: Schema.String,
  registeredAt: Schema.String,
});
type StoredDevice = typeof StoredDevice.Type;
const StoredKeyJson = Schema.fromJsonString(StoredKey);
const decodeStoredKey = Schema.decodeEffect(StoredKeyJson);
const StoredDevicesJson = Schema.fromJsonString(Schema.Array(StoredDevice));
const decodeStoredDevices = Schema.decodeEffect(StoredDevicesJson);

const storeError = (detail: string) => () => new PhonePushError({ reason: "store", detail });

const MAX_REMEMBERED_RUNS = 500;

export const make = Effect.fn("PhonePushService.make")(function* (options?: {
  /** Tests point every push at a stand-in for Apple. */
  readonly apnsOrigin?: string;
}) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const sessions = yield* SessionStore.SessionStore;
  const settings = yield* ServerSettings.ServerSettingsService;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const fileSystem = yield* FileSystem.FileSystem;
  const pathContext = yield* Effect.context<Effect.Services<ReturnType<typeof expandHomePath>>>();
  const apnsOrigin =
    options?.apnsOrigin ??
    Option.getOrUndefined(yield* Config.String("T3CODE_APNS_ORIGIN").pipe(Config.option));
  const writes = Semaphore.makeUnsafe(1);
  const version = yield* SubscriptionRef.make(0);
  const providerToken = makeProviderTokenCache();

  const writeSecret = <A>(name: string, schema: Schema.Codec<A, string>, value: A) =>
    Schema.encodeEffect(schema)(value).pipe(
      Effect.flatMap((text) => secrets.set(name, new TextEncoder().encode(text))),
      Effect.mapError(storeError(`Could not save ${name}.`)),
    );

  const damagedKey = storeError("The saved APNs key is damaged. Set it again.");
  // A damaged key stays damaged until setKey replaces it, so its failure is kept too.
  const keyRef = yield* Ref.make<Exit.Exit<Option.Option<ApnsKey>, PhonePushError> | undefined>(
    undefined,
  );
  const loadKey = Effect.gen(function* () {
    const cached = yield* Ref.get(keyRef);
    if (cached !== undefined) return yield* cached;
    const stored = yield* secrets
      .get(KEY_SECRET)
      .pipe(Effect.mapError(storeError(`Could not read ${KEY_SECRET}.`)));
    const key = yield* Effect.exit(
      Option.match(stored, {
        onNone: () => Effect.succeed(Option.none<ApnsKey>()),
        onSome: (bytes) =>
          decodeStoredKey(new TextDecoder().decode(bytes)).pipe(
            Effect.mapError(damagedKey),
            Effect.flatMap((value) =>
              Effect.try({
                try: () =>
                  Option.some<ApnsKey>({
                    keyId: value.keyId,
                    teamId: value.teamId,
                    privateKey: parseApnsPrivateKey(value.privateKeyPem),
                  }),
                catch: damagedKey,
              }),
            ),
          ),
      }),
    );
    return yield* yield* Ref.modify(keyRef, (current) =>
      current === undefined ? [key, key] : [current, current],
    );
  });

  const devicesRef = yield* Ref.make<ReadonlyArray<StoredDevice> | undefined>(undefined);
  const loadDevices = Effect.gen(function* () {
    const cached = yield* Ref.get(devicesRef);
    if (cached !== undefined) return cached;
    const stored = yield* secrets
      .get(DEVICES_SECRET)
      .pipe(Effect.mapError(storeError(`Could not read ${DEVICES_SECRET}.`)));
    // Phones register again whenever they connect, so a list that no longer decodes (damaged, or
    // saved before phones were tied to sessions) starts empty rather than stopping every push.
    // A failed read is not that: it fails, so no later write drops the phones.
    const devices = Option.isNone(stored)
      ? []
      : yield* decodeStoredDevices(new TextDecoder().decode(stored.value)).pipe(
          Effect.catch(() =>
            Effect.logWarning("phone list does not decode; starting empty").pipe(
              Effect.as<ReadonlyArray<StoredDevice>>([]),
            ),
          ),
        );
    return yield* Ref.modify(devicesRef, (current) =>
      current === undefined ? [devices, devices] : [current, current],
    );
  });
  const updateDevices = <E = never>(
    change: (devices: ReadonlyArray<StoredDevice>) => Effect.Effect<ReadonlyArray<StoredDevice>, E>,
  ) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const before = yield* loadDevices;
        const after = yield* change(before);
        if (after === before) return;
        yield* writeSecret(DEVICES_SECRET, StoredDevicesJson, after);
        yield* Ref.set(devicesRef, after);
        yield* SubscriptionRef.update(version, (n) => n + 1);
      }),
    );

  const status: PhonePushService["Service"]["status"] = Effect.gen(function* () {
    const key = yield* loadKey;
    const devices = yield* loadDevices;
    return {
      key: Option.match(key, {
        onNone: () => null,
        onSome: ({ keyId, teamId }) => ({ keyId, teamId }),
      }),
      devices: devices.map(({ deviceId, label, apsEnvironment, registeredAt }) => ({
        deviceId,
        label,
        apsEnvironment,
        registeredAt,
      })),
    };
  });

  const statusChanges: PhonePushService["Service"]["statusChanges"] = SubscriptionRef.changes(
    version,
  ).pipe(Stream.mapEffect(() => status));

  const registerDevice: PhonePushService["Service"]["registerDevice"] = Effect.fn(
    "PhonePushService.registerDevice",
  )(function* (device, caller) {
    const registeredAt = DateTime.formatIso(yield* DateTime.now);
    yield* updateDevices((devices) => {
      const existing = devices.find((entry) => entry.deviceId === device.deviceId);
      // Knowing a phone's id is not enough to take it over: the push token, which only that phone
      // and this server hold, proves it is the same phone.
      if (
        existing !== undefined &&
        existing.sessionId !== caller.sessionId &&
        existing.pushToken !== device.pushToken &&
        !managesPhones(caller)
      ) {
        return Effect.fail(notYourPhone());
      }
      if (
        existing !== undefined &&
        existing.pushToken === device.pushToken &&
        existing.label === device.label &&
        existing.bundleId === device.bundleId &&
        existing.apsEnvironment === device.apsEnvironment &&
        existing.sessionId === caller.sessionId
      ) {
        return Effect.succeed(devices);
      }
      // A reinstall can bring an old token back under a new id; the token names the phone.
      return Effect.succeed([
        ...devices.filter(
          (entry) => entry.deviceId !== device.deviceId && entry.pushToken !== device.pushToken,
        ),
        { ...device, sessionId: caller.sessionId, registeredAt },
      ]);
    });
    return { keyConfigured: Option.isSome(yield* loadKey) };
  });

  const unregisterDevice: PhonePushService["Service"]["unregisterDevice"] = Effect.fn(
    "PhonePushService.unregisterDevice",
  )(function* (deviceId, caller) {
    yield* updateDevices((devices) => {
      const existing = devices.find((entry) => entry.deviceId === deviceId);
      if (existing === undefined) return Effect.succeed(devices);
      if (existing.sessionId !== caller.sessionId && !managesPhones(caller)) {
        return Effect.fail(notYourPhone());
      }
      return Effect.succeed(devices.filter((entry) => entry !== existing));
    });
  });

  const withoutSession = (sessionIds: (sessionId: string) => boolean) =>
    updateDevices((devices) =>
      Effect.succeed(
        devices.some((device) => sessionIds(device.sessionId))
          ? devices.filter((device) => !sessionIds(device.sessionId))
          : devices,
      ),
    );

  /** The phones whose session can still connect; the rest are dropped. A revoked phone gets nothing. */
  const activeDevices = Effect.gen(function* () {
    const active = new Set(
      (yield* sessions
        .listActive()
        .pipe(Effect.mapError(storeError("Could not read this server's sessions.")))).map(
        (session) => String(session.sessionId),
      ),
    );
    yield* withoutSession((sessionId) => !active.has(sessionId));
    return yield* loadDevices;
  });

  const setThreadAlert: PhonePushService["Service"]["setThreadAlert"] = Effect.fn(
    "PhonePushService.setThreadAlert",
  )(function* ({ threadId, on }) {
    yield* settings
      .updatePhoneAlertThread(threadId, on)
      .pipe(Effect.mapError(storeError("Could not save the thread's phone alerts.")));
  });

  const setKey: PhonePushService["Service"]["setKey"] = Effect.fn("PhonePushService.setKey")(
    function* ({ key }) {
      if (key === null) {
        yield* writes.withPermits(1)(
          secrets
            .remove(KEY_SECRET)
            .pipe(
              Effect.mapError(storeError("Could not remove the key.")),
              Effect.andThen(Ref.set(keyRef, Exit.succeed(Option.none<ApnsKey>()))),
            ),
        );
      } else {
        const path = yield* expandHomePath(key.keyFilePath).pipe(
          Effect.provideContext(pathContext),
        );
        const pem = yield* fileSystem.readFileString(path).pipe(
          Effect.tapError((cause) => Effect.logDebug("phone push: unreadable key file", cause)),
          Effect.mapError(
            () =>
              new PhonePushError({
                reason: "unreadable-key-file",
                detail: `Could not read ${path} on this computer.`,
              }),
          ),
        );
        const privateKey = yield* Effect.try({
          try: () => parseApnsPrivateKey(pem),
          catch: () =>
            new PhonePushError({
              reason: "bad-key",
              detail: `${path} is not an APNs key (.p8) file.`,
            }),
        });
        const saved = Option.some<ApnsKey>({ keyId: key.keyId, teamId: key.teamId, privateKey });
        yield* writes.withPermits(1)(
          writeSecret(KEY_SECRET, StoredKeyJson, {
            keyId: key.keyId,
            teamId: key.teamId,
            privateKeyPem: pem,
          }).pipe(Effect.andThen(Ref.set(keyRef, Exit.succeed(saved)))),
        );
      }
      yield* SubscriptionRef.update(version, (n) => n + 1);
      return yield* status;
    },
  );

  const send = Effect.fn("PhonePushService.send")(function* (alert: ApnsAlert) {
    const key = yield* loadKey;
    if (Option.isNone(key)) {
      return yield* new PhonePushError({
        reason: "no-key",
        detail: "This computer has no APNs key yet. Set one in Settings → Notifications.",
      });
    }
    const devices = yield* activeDevices;
    if (devices.length === 0) {
      return yield* new PhonePushError({
        reason: "no-devices",
        detail: "No phone has registered with this computer. Open T3 Fork and allow notifications.",
      });
    }
    const token = providerToken(
      key.value,
      Math.floor((yield* DateTime.now).epochMilliseconds / 1000),
    );
    const payload = apnsAlertPayload(alert);
    const failures: Array<{ readonly device: string; readonly reason: string }> = [];
    const gone = new Set<string>();
    let delivered = 0;
    for (const environment of ["production", "sandbox"] as const) {
      const targets = devices.filter((device) => device.apsEnvironment === environment);
      if (targets.length === 0) continue;
      const responses = yield* Effect.tryPromise({
        try: () =>
          sendApnsAlerts({
            origin: apnsOrigin ?? APNS_ORIGINS[environment],
            providerToken: token,
            requests: targets.map((device) => ({
              topic: device.bundleId,
              deviceToken: device.pushToken,
              payload,
            })),
          }),
        catch: (cause) => (cause instanceof Error ? cause.message : "unreachable"),
      }).pipe(
        Effect.catch((reason) =>
          Effect.succeed(targets.map((): ApnsResponse => ({ status: 0, reason }))),
        ),
      );
      responses.forEach((response, index) => {
        const device = targets[index]!;
        if (response.status === 200) {
          delivered += 1;
          return;
        }
        if (apnsDeviceGone(response)) gone.add(device.deviceId);
        failures.push({
          device: device.label,
          reason: response.reason ?? `APNs answered ${response.status}.`,
        });
      });
    }
    if (gone.size > 0) {
      yield* updateDevices((current) =>
        Effect.succeed(current.filter((device) => !gone.has(device.deviceId))),
      );
    }
    if (failures.length > 0) {
      yield* Effect.logWarning("phone push not delivered to every device", { failures });
    }
    return { delivered, failures };
  });

  const notify: PhonePushService["Service"]["notify"] = Effect.fn("PhonePushService.notify")(
    function* (input) {
      const environmentId = yield* serverEnvironment.getEnvironmentId;
      return yield* send({ ...input, environmentId });
    },
  );

  const sendTest: PhonePushService["Service"]["sendTest"] = Effect.gen(function* () {
    const environmentId = yield* serverEnvironment.getEnvironmentId;
    return yield* send({
      environmentId,
      threadId: null,
      title: "T3 Code",
      body: "Phone notifications work.",
    });
  }).pipe(Effect.withSpan("PhonePushService.sendTest"));

  // The latest finished reply of each marked thread's running run; read when the run ends.
  const replies = new Map<RunId, string>();
  const endedRuns = new Set<RunId>();
  const phases = new Map<ThreadId, AgentAwarenessPhase | null>();

  const rememberEnded = (runId: RunId) => {
    endedRuns.add(runId);
    replies.delete(runId);
    if (endedRuns.size > MAX_REMEMBERED_RUNS) {
      endedRuns.delete(endedRuns.values().next().value!);
    }
  };

  const notifyQuietly = (input: Parameters<typeof notify>[0]) =>
    notify(input).pipe(
      Effect.catch((error) =>
        Effect.logWarning("phone push failed", { threadId: input.threadId, error: error.detail }),
      ),
    );

  const checkPhase = Effect.fnUntraced(function* (
    threadId: ThreadId,
    marked: boolean,
    stateAlerts: boolean,
  ) {
    const thread = (yield* threads.getAgentAwarenessSnapshot(threadId)).threads[0];
    // Crew, subagents and side chats stay quiet, as in upstream's relay.
    if (thread === undefined || thread.archivedAt !== null || !isTopLevelThread(thread)) {
      phases.delete(threadId);
      return;
    }
    const project = yield* projects.getById(thread.projectId);
    if (Option.isNone(project)) return;
    const environmentId = yield* serverEnvironment.getEnvironmentId;
    const state = projectThreadAwarenessV2({ environmentId, project: project.value, thread });
    const next = state?.phase ?? null;
    const previous = phases.has(threadId) ? phases.get(threadId) : undefined;
    phases.set(threadId, next);
    const alert = phaseAlert({ previous, next, marked, stateAlerts });
    if (alert === null || state === null) return;
    yield* notifyQuietly({
      threadId,
      title: thread.title,
      body: `${state.headline}: ${project.value.title}`,
    });
  });

  const handleEvent = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
    if (
      event.type !== "turn-item.updated" &&
      event.type !== "run.updated" &&
      event.type !== "runtime-request.updated"
    ) {
      return;
    }
    // Nothing can be sent before a key and a phone exist, so skip the reads.
    const key = yield* loadKey.pipe(Effect.orElseSucceed(() => Option.none<ApnsKey>()));
    if (Option.isNone(key) || (yield* loadDevices).length === 0) return;
    const current = yield* settings.getSettings;
    const marked = current.phoneAlertThreadIds.includes(event.threadId);
    if (event.type === "turn-item.updated") {
      const text = marked ? completedReplyText(event.payload) : null;
      if (text !== null && event.payload.runId !== null && !endedRuns.has(event.payload.runId)) {
        replies.set(event.payload.runId, text);
      }
      return;
    }
    if (marked && event.type === "run.updated" && !endedRuns.has(event.payload.id)) {
      const run = event.payload;
      if (ThreadManagement.isTerminalRunStatus(run.status)) {
        const alert = runEndAlert({
          run,
          reply: replies.get(run.id) ?? null,
          sessionRotation: isSessionRotationMessage(run.userMessageId),
        });
        rememberEnded(run.id);
        if (alert !== null) {
          const thread = yield* threads.getThreadShell(event.threadId);
          yield* notifyQuietly({
            threadId: event.threadId,
            title: thread?.title ?? "T3 Code",
            body: alert.body,
          });
        }
      }
    }
    if (marked || current.phoneThreadStateAlerts) {
      yield* checkPhase(event.threadId, marked, current.phoneThreadStateAlerts);
    }
  });

  const start: PhonePushService["Service"]["start"] = Effect.fn("PhonePushService.start")(
    function* () {
      // Sending checks sessions itself; these keep the Phones list in Settings current.
      const sessionChanges = yield* sessions.subscribeChanges;
      yield* activeDevices.pipe(
        Effect.catch((error) =>
          Effect.logWarning("could not drop phones of ended sessions", { error: error.detail }),
        ),
      );
      yield* forkParked(
        Stream.runForEach(sessionChanges, (change) =>
          change.type === "clientRemoved"
            ? withoutSession((sessionId) => sessionId === change.sessionId).pipe(
                Effect.catch((error) =>
                  Effect.logWarning("could not drop a revoked session's phone", {
                    error: error.detail,
                  }),
                ),
              )
            : Effect.void,
        ),
      );
      yield* forkParked(
        Stream.runForEach(threads.streamDomainEvents, (event) =>
          handleEvent(event).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("phone push could not read a thread event", { cause }),
            ),
          ),
        ),
      );
    },
  );

  return PhonePushService.of({
    registerDevice,
    unregisterDevice,
    setThreadAlert,
    status,
    statusChanges,
    setKey,
    notify,
    sendTest,
    start,
  });
});

export const layer = Layer.effect(PhonePushService, make());
