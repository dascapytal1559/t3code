import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { readAloudSupported, registerVoiceModeHost } from "./voiceModeStore";

/**
 * Lends voice mode this screen's reply box and send while the screen is up, so a spoken reply goes
 * out exactly as a typed one would. Opening an agent's thread moves a running voice mode to it.
 */
export function useVoiceModeHost(input: {
  /** Null while the thread cannot take a spoken reply: a draft, or a reply bound elsewhere. */
  readonly threadRef: ScopedThreadRef | null;
  readonly threadKey: string;
  readonly draftKey: string | null;
  /** An agent's thread: a pinned one, the ones the home shows as tiles. */
  readonly agent: boolean;
  /** Called as a spoken reply starts: whatever stands in for the reply box gives way to it. */
  readonly openReplyBox: () => void;
  readonly send: () => Promise<boolean>;
}) {
  const { threadRef, threadKey, draftKey, agent } = input;
  // A reply spoken minutes after voice mode started goes out through the screen's send as it is then.
  const openReplyBox = useEffectEvent(() => input.openReplyBox());
  const send = useEffectEvent(() => input.send());
  const environmentId = threadRef?.environmentId ?? null;
  const threadId = threadRef?.threadId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this screen with the app-wide voice mode store while it is up
  useEffect(() => {
    if (!readAloudSupported || environmentId === null || threadId === null || draftKey === null) {
      return;
    }
    return registerVoiceModeHost(threadKey, {
      threadRef: { environmentId, threadId },
      draftKey,
      agent,
      openReplyBox: () => openReplyBox(),
      send: () => send(),
    });
  }, [environmentId, threadId, threadKey, draftKey, agent]);
}
