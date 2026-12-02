import { emphasisStrength } from "@t3tools/client-runtime/usage-emphasis";

/** A text colour, not an opacity: the page already dims loading figures with opacity. */
export function emphasisColor(position: number): string {
  return `color-mix(in oklab, var(--foreground) ${Math.round(emphasisStrength(position) * 100)}%, var(--background))`;
}
