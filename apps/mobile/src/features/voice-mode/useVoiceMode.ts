import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { readAloudSupported, registerVoiceModeHost } from "./voiceModeStore";

/**
 * Lets voice mode run on the thread this screen shows: it reads the screen's reply box and sends
 * through the screen's own send, so a spoken reply goes out exactly as a typed one would.
 */
export function useVoiceModeHost(input: {
  /** Null while the thread cannot take a spoken reply: a draft, or a reply bound elsewhere. */
  readonly threadRef: ScopedThreadRef | null;
  readonly threadKey: string;
  readonly draftKey: string | null;
  readonly title: string;
  /** Called as a spoken reply starts: whatever stands in for the reply box gives way to it. */
  readonly openReplyBox: () => void;
  readonly send: () => Promise<boolean>;
}) {
  const { threadRef, threadKey, draftKey } = input;
  // A reply spoken minutes after voice mode started goes out through the screen's send as it is
  // then, under the title it has then.
  const title = useEffectEvent(() => input.title);
  const openReplyBox = useEffectEvent(() => input.openReplyBox());
  const send = useEffectEvent(() => input.send());
  const environmentId = threadRef?.environmentId ?? null;
  const threadId = threadRef?.threadId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this screen with the app-wide voice mode store, and ends voice mode when the screen goes
  useEffect(() => {
    if (!readAloudSupported || environmentId === null || threadId === null || draftKey === null) {
      return;
    }
    return registerVoiceModeHost(threadKey, {
      threadRef: { environmentId, threadId },
      draftKey,
      title: () => title(),
      openReplyBox: () => openReplyBox(),
      send: () => send(),
    });
  }, [environmentId, threadId, threadKey, draftKey]);
}
