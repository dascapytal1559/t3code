import { isCrewOf } from "@t3tools/client-runtime/coordinator-group";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { readThreadShell } from "./entities";

export function readIsCrewThread(ref: ScopedThreadRef): boolean {
  const thread = readThreadShell(ref);
  return (
    thread?.crewOf !== undefined &&
    isCrewOf(thread, readThreadShell(scopeThreadRef(ref.environmentId, thread.crewOf)))
  );
}
