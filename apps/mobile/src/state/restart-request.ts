import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, RestartRequest } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { serverEnvironment } from "./server";

const NO_RESTART_REQUEST_ATOM = Atom.make(AsyncResult.initial<never, never>(false)).pipe(
  Atom.withLabel("mobile-restart-request:none"),
);

/** The restart the environment's server waits for; it holds every new turn until it happens. */
export function useRestartRequest(environmentId: EnvironmentId | null): RestartRequest | null {
  const state = useAtomValue(
    environmentId === null
      ? NO_RESTART_REQUEST_ATOM
      : serverEnvironment.restartRequest({ environmentId, input: {} }),
  );
  return AsyncResult.getOrElse(state, () => null)?.request ?? null;
}
