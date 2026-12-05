import { EnvironmentRegistry } from "@t3tools/client-runtime/connection";
import { request } from "@t3tools/client-runtime/rpc";
import {
  type EnvironmentId,
  MOBILE_ERROR_REPORTS_MAX_PER_CALL,
  type MobileErrorReport,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { SavedMobileError } from "../features/observability/mobile-error-report";
import {
  type MobileErrorStore,
  mobileErrorStore,
  onMobileErrorSaved,
} from "../features/observability/mobile-error-store";

const SEND_TIMEOUT = "15 seconds";
// Saved errors wait for a connection; a launch usually connects within this.
const RETRY_INTERVAL = "1 minute";

const decodeSaved = Schema.decodeUnknownOption(Schema.fromJsonString(SavedMobileError));

/**
 * Where a saved error may go: only the environment whose screen raised it, since another may be
 * someone else's server. A screen that shows no one environment, such as Home, leaves only the
 * phone's sole paired environment, if it has just one. Null drops the error.
 */
function destinationOf(
  environmentId: EnvironmentId | null,
  paired: ReadonlySet<EnvironmentId>,
): EnvironmentId | null {
  if (environmentId !== null) return paired.has(environmentId) ? environmentId : null;
  const [only, ...others] = paired;
  return others.length === 0 ? (only ?? null) : null;
}

/**
 * Sends each saved error, oldest first, to its one destination, where it waits while that
 * environment is offline. Deletes what was sent and returns whether any are left.
 */
export const sendSavedMobileErrors = Effect.fn("mobile.errors.send")(function* <E>(
  store: MobileErrorStore,
  pairedEnvironmentIds: ReadonlySet<EnvironmentId>,
  send: (
    environmentId: EnvironmentId,
    reports: ReadonlyArray<MobileErrorReport>,
  ) => Effect.Effect<void, E>,
) {
  const byEnvironment = new Map<
    EnvironmentId,
    Array<{ readonly name: string; readonly report: MobileErrorReport }>
  >();
  for (const file of store.list()) {
    const saved = decodeSaved(file.text);
    const environmentId = Option.isSome(saved)
      ? destinationOf(saved.value.environmentId, pairedEnvironmentIds)
      : null;
    // A file no build can read would block every later one.
    if (Option.isNone(saved) || environmentId === null) {
      store.remove(file.name);
      continue;
    }
    const queue = byEnvironment.get(environmentId) ?? [];
    queue.push({ name: file.name, report: saved.value.report });
    byEnvironment.set(environmentId, queue);
  }
  let left = false;
  for (const [environmentId, queue] of byEnvironment) {
    for (let start = 0; start < queue.length; start += MOBILE_ERROR_REPORTS_MAX_PER_CALL) {
      const batch = queue.slice(start, start + MOBILE_ERROR_REPORTS_MAX_PER_CALL);
      const reports = batch.map((entry) => entry.report);
      // An exit, not an error channel: tearing an environment down interrupts its request.
      if (!Exit.isSuccess(yield* Effect.exit(send(environmentId, reports)))) {
        left = true;
        break;
      }
      for (const entry of batch) store.remove(entry.name);
    }
  }
  return left;
});

/** Fork: sends the phone's saved JavaScript errors to the error logs of the servers that raised them. */
export const layerReporter = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const requests = yield* Queue.sliding<void>(1);
    const requestSend = () => Queue.offerUnsafe(requests, undefined);
    let waiting = true;

    const send = (environmentId: EnvironmentId, reports: ReadonlyArray<MobileErrorReport>) =>
      registry
        .run(environmentId, request(WS_METHODS.serverReportMobileErrors, { reports }))
        .pipe(Effect.timeout(SEND_TIMEOUT), Effect.asVoid);

    const run = Effect.gen(function* () {
      const entries = yield* SubscriptionRef.get(registry.entries);
      waiting = yield* sendSavedMobileErrors(mobileErrorStore, new Set(entries.keys()), send);
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not send the phone's saved errors.", cause),
      ),
    );

    yield* Effect.acquireRelease(
      Effect.sync(() =>
        onMobileErrorSaved(() => {
          waiting = true;
          requestSend();
        }),
      ),
      (remove) => Effect.sync(remove),
    );
    yield* SubscriptionRef.changes(registry.entries).pipe(
      Stream.runForEach(() => Effect.sync(requestSend)),
      Effect.forkScoped,
    );
    yield* Stream.fromQueue(requests).pipe(
      Stream.debounce("2 seconds"),
      Stream.runForEach(() => run),
      Effect.forkScoped,
    );
    yield* Effect.sync(() => {
      if (waiting) requestSend();
    }).pipe(Effect.repeat(Schedule.spaced(RETRY_INTERVAL)), Effect.forkScoped);
  }),
);
