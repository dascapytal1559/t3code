import { requireOptionalNativeModule } from "expo";
import * as Linking from "expo-linking";
import type { LiveActivity, LiveActivityFactory } from "expo-widgets";

import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";
import type { VoiceModeActivityProps } from "../../widgets/VoiceModeActivity";
import { voiceModeActivityCommand, voiceModeActivityProps } from "./voiceModeActivity";
import { voiceModeAtom, type ActiveVoiceMode } from "./voiceModeAtom";
import { stopVoiceMode, voiceModeControls } from "./voiceModeStore";

function propsFor(active: ActiveVoiceMode): VoiceModeActivityProps {
  const { environmentId, threadId } = active.threadRef;
  return voiceModeActivityProps(
    {
      title:
        appAtomRegistry.get(environmentThreadShells.threadShellAtom(active.threadRef))?.title ?? "",
      view: active.view,
      deepLink: `${Linking.createURL("/")}threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
    },
    m,
  );
}

/**
 * Voice mode on the lock screen and in the Dynamic Island while it is on, started and updated by
 * the app itself. Its buttons run in this process (expo-widgets' LiveActivityIntent), so they
 * work locked, with voice mode's audio keeping the app running.
 */
export function installVoiceModeLiveActivity(): () => void {
  return startVoiceModeLiveActivity().stop;
}

export function startVoiceModeLiveActivity(): {
  readonly stop: () => void;
  /** Resolves once the lock screen has caught up with everything so far. */
  readonly settled: () => Promise<void>;
} {
  let work: Promise<void> = Promise.resolve();
  const settled = async () => {
    for (let seen = null; seen !== work;) {
      seen = work;
      await seen;
    }
  };
  // Personal Team builds leave the widget extension out.
  if (!requireOptionalNativeModule("ExpoWidgets")) return { stop: () => undefined, settled };
  let disposed = false;
  let factory: LiveActivityFactory<VoiceModeActivityProps> | null = null;
  let activity: LiveActivity<VoiceModeActivityProps> | null = null;
  let shown: string | null = null;
  /** Swiped away, or refused by iOS: stays off until voice mode next starts. */
  let declined = false;
  // One at a time, so an end can never overtake the start it follows.
  const queue = (step: () => Promise<void>) => {
    work = work.then(step).catch(() => {});
  };

  const sync = (active: ActiveVoiceMode | null) =>
    queue(async () => {
      if (disposed || factory === null) return;
      if (active === null) {
        declined = false;
        shown = null;
        const ended = activity;
        activity = null;
        await ended?.end("immediate");
        return;
      }
      if (declined) return;
      const props = propsFor(active);
      const serialized = JSON.stringify(props);
      if (serialized === shown) return;
      shown = serialized;
      if (activity === null) {
        try {
          activity = factory.start(props);
        } catch {
          // Live Activities are off in Settings, or the app is not in front.
          declined = true;
        }
        return;
      }
      const current = activity;
      try {
        await current.update(props);
      } catch {
        activity = null;
        declined = true;
        await current.end("immediate").catch(() => {});
      }
    });

  let unsubscribe: () => void = () => undefined;
  let interactions: { remove(): void } | null = null;
  queue(async () => {
    const [{ default: VoiceModeActivity }, { addUserInteractionListener }] = await Promise.all([
      import("../../widgets/VoiceModeActivity"),
      import("expo-widgets"),
    ]);
    if (disposed) return;
    factory = VoiceModeActivity;
    // Voice mode is never on at launch: a card left by a session the system ended has dead buttons.
    VoiceModeActivity.dismissEnded();
    await Promise.all(VoiceModeActivity.getInstances().map((left) => left.end("immediate")));
    interactions = addUserInteractionListener((event) => {
      if (activity === null || event.source !== activity.getId()) return;
      const command = voiceModeActivityCommand(
        event.target,
        appAtomRegistry.get(voiceModeAtom)?.view ?? null,
      );
      if (command === "end") void stopVoiceMode();
      else if (command !== null) voiceModeControls[command]();
    });
    unsubscribe = appAtomRegistry.subscribe(voiceModeAtom, sync, { immediate: true });
  });

  return {
    stop: () => {
      disposed = true;
      unsubscribe();
      interactions?.remove();
    },
    settled,
  };
}
