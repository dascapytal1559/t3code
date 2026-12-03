/** Fork: how the phone home draws its agents: today's tiles, or one of two worlds. */
export const HOME_STYLES = ["tiles", "seaChart", "commandDeck"] as const;
export type HomeStyle = (typeof HOME_STYLES)[number];

/** The stored choice, or the tiles when nothing valid is stored. */
export function resolveHomeStyle(stored: unknown): HomeStyle {
  return HOME_STYLES.find((style) => style === stored) ?? "tiles";
}
