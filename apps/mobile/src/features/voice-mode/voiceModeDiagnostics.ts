import type { VoiceModeView } from "./voiceModeSession";

/**
 * Off since the AirPods recording test build passed (4 Dec 2026). On, the voice panel shows the microphone iOS records from
 * and every headphone control and mute change that reaches the app. Watching mute changes also
 * opts the app into iOS's AirPods mute gesture, so turning this off removes that too.
 */
export const VOICE_MODE_DIAGNOSTICS = false;

/** iOS's own names, untranslated, as a log line would show them. */
export function voiceModeDiagnostics(view: Pick<VoiceModeView, "input" | "received">): string {
  const microphone =
    view.input === null
      ? "mic none"
      : `mic ${view.input.port}${view.input.highQuality ? " high quality" : ""}`;
  const received =
    view.received.length === 0
      ? "nothing received"
      : view.received.map((entry) => `#${entry.count} ${entry.signal}`).join(", ");
  return `${microphone} · ${received}`;
}
