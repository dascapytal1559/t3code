import type { OrchestrationMessageContext, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import type { VoiceModeView } from "./voiceModeSession";

export interface ActiveVoiceMode {
  readonly threadKey: string;
  readonly threadRef: ScopedThreadRef;
  readonly view: VoiceModeView;
}

/** The agent's thread voice mode is running on, with what it is doing. One at a time. */
export const voiceModeAtom = Atom.make<ActiveVoiceMode | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:voice-mode"),
);

/**
 * A message's context as it leaves the phone: marked as heard when its thread is the one in voice
 * mode, so the agent answers for the ear. Typed and spoken messages are marked alike.
 */
export function heardInVoiceMode(
  context: OrchestrationMessageContext | undefined,
  threadKey: string,
): OrchestrationMessageContext | undefined {
  if (appAtomRegistry.get(voiceModeAtom)?.threadKey !== threadKey) return context;
  return { version: 1, records: [], ...context, listening: true };
}
