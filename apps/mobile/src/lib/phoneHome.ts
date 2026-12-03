/**
 * Fork: what the iPhone opens on. With no home it opens on the first agent's thread, with a bottom
 * nav; the other three are homes that draw the agents as tiles or as one of two worlds.
 */
export const PHONE_HOMES = ["none", "tiles", "seaChart", "commandDeck"] as const;
export type PhoneHome = (typeof PHONE_HOMES)[number];

/** The stored choice, or no home when nothing valid is stored. */
export function resolvePhoneHome(stored: unknown): PhoneHome {
  return PHONE_HOMES.find((home) => home === stored) ?? "none";
}
