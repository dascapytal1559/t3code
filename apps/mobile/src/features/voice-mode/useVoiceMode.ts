import { useEffect, useEffectEvent } from "react";

import { readAloudSupported, registerVoiceModeHost } from "./voiceModeStore";

/**
 * Lends voice mode this screen's reply box and send while the screen is up, so a spoken reply goes
 * out exactly as a typed one would. Opening a thread never moves voice mode to it.
 */
export function useVoiceModeHost(input: {
  /** False while the thread cannot take a spoken reply: a draft, or a reply bound elsewhere. */
  readonly replies: boolean;
  readonly threadKey: string;
  readonly draftKey: string | null;
  /** Called as a spoken reply starts: whatever stands in for the reply box gives way to it. */
  readonly openReplyBox: () => void;
  readonly send: () => Promise<boolean>;
}) {
  const { replies, threadKey, draftKey } = input;
  // A reply spoken minutes after voice mode started goes out through the screen's send as it is then.
  const openReplyBox = useEffectEvent(() => input.openReplyBox());
  const send = useEffectEvent(() => input.send());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this screen with the app-wide voice mode store while it is up
  useEffect(() => {
    if (!readAloudSupported || !replies || draftKey === null) return;
    return registerVoiceModeHost(threadKey, {
      draftKey,
      openReplyBox: () => openReplyBox(),
      send: () => send(),
    });
  }, [replies, threadKey, draftKey]);
}
