import type { Preferences } from "../../persistence/mobile-preferences";

/** How long voice mode waits for the next Action button press, in milliseconds. */
export const ACTION_BUTTON_WINDOW = { min: 1000, max: 4000, step: 250, default: 2000 } as const;

export function voiceModeActionButtonWindow(
  preferences: Pick<Preferences, "voiceModeActionButtonWindow">,
): number {
  return preferences.voiceModeActionButtonWindow ?? ACTION_BUTTON_WINDOW.default;
}
