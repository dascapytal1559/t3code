/**
 * Fork: what the iPhone opens on. With no home it opens on the first agent's thread, with a bottom
 * nav; with tiles it opens on a home that draws the agents as tiles.
 */
export const PHONE_HOMES = ["none", "tiles"] as const;
export type PhoneHome = (typeof PHONE_HOMES)[number];

/** The stored choice, or no home when nothing valid is stored. */
export function resolvePhoneHome(stored: unknown): PhoneHome {
  return PHONE_HOMES.find((home) => home === stored) ?? "none";
}
