import { useAtomValue } from "@effect/atom-react";
import { resolveAppCoordinatorGroup } from "@t3tools/client-runtime/coordinator-group";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";
import { environmentThreadShells } from "./threads";

const crewThreadKeyListAtom = Atom.make((get) =>
  [...resolveAppCoordinatorGroup(get(environmentThreadShells.threadShellsAtom)).crew]
    .map((thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)))
    .sort()
    .join("\n"),
).pipe(Atom.withLabel("mobile-crew-thread-key-list"));

const crewThreadKeysAtom = Atom.make(
  (get): ReadonlySet<string> => new Set(get(crewThreadKeyListAtom).split("\n")),
).pipe(Atom.withLabel("mobile-crew-thread-keys"));

export function useCrewThreadKeys(): ReadonlySet<string> {
  return useAtomValue(crewThreadKeysAtom);
}

export function readIsCrewThread(ref: ScopedThreadRef): boolean {
  return appAtomRegistry.get(crewThreadKeysAtom).has(scopedThreadKey(ref));
}
