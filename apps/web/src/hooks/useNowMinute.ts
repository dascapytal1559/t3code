import { minuteTick, wakeClocks } from "@t3tools/client-runtime/clock";
import { useSyncExternalStore } from "react";

import { subscribeDocumentReturn } from "../lib/documentActivity";

export function useNowMinute(): string {
  return useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot, minuteTick.getSnapshot);
}

/** Epoch ms floored to the minute; `minuteTick`'s snapshot is UTC without an offset. */
export function useNowMinuteMs(): number {
  return Date.parse(`${useNowMinute()}:00Z`);
}

/** Catches every clock up when the window is shown or focused again. */
export function startClockWake(): () => void {
  return subscribeDocumentReturn(wakeClocks);
}
