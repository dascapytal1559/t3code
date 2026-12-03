import type { PaintUsageSplit } from "@t3tools/client-runtime/usage-breakdowns";
import { emphasisStrength } from "@t3tools/client-runtime/usage-emphasis";
import { usageSplitHex } from "@t3tools/client-runtime/usage-split-palette";

import { useControlTheme } from "../../components/ui/useControlTheme";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";

const HEX = /^#[\da-f]{6}$/i;

// The default theme's text and page, for a theme whose own are not plain hex.
const FALLBACK = {
  light: { foreground: "#27272a", background: "#fcfcfc" },
  dark: { foreground: "#f5f5f5", background: "#0a0a0a" },
};

/** The Usage page's drawn colours, mixed from the theme's text and page as the desktop mixes them. */
export interface UsageInk {
  /** Draws a usage split colour as hex. */
  readonly paint: PaintUsageSplit;
  /** A figure's text colour by its place on the emphasis scale: a colour, so loading can still dim it. */
  readonly emphasis: (position: number) => string;
  /** The switch's track, its raised segment, and a label that reads on the track. */
  readonly track: string;
  readonly thumb: string;
  readonly trackLabel: string;
  /** The lines of a card's tree: solid, so a trunk and a branch that overlap do not darken. */
  readonly tree: string;
}

export function usageInk(
  colors: {
    readonly "--color-foreground": string;
    readonly "--color-screen": string;
    readonly "--color-card": string;
    readonly "--color-foreground-muted": string;
  },
  dark: boolean,
): UsageInk {
  const fallback = dark ? FALLBACK.dark : FALLBACK.light;
  const solid = (color: string, otherwise: string) => {
    const flat = flattenThemeColor(color, fallback.background);
    return HEX.test(flat) ? flat : otherwise;
  };
  const ground = {
    foreground: solid(colors["--color-foreground"], fallback.foreground),
    background: solid(colors["--color-screen"], fallback.background),
  };
  const paint: PaintUsageSplit = (color) => usageSplitHex(color, dark, ground);
  const track = paint({ ink: 6 });
  const card = solid(colors["--color-card"], ground.background);
  const muted = solid(colors["--color-foreground-muted"], ground.foreground);
  return {
    paint,
    emphasis: (position) => paint({ ink: Math.round(emphasisStrength(position) * 100) }),
    track,
    thumb: dark ? paint({ ink: 14 }) : card,
    trackLabel: themeColorWithContrast(muted, track),
    tree: flattenThemeColor(themeColorWithAlpha(muted, 0.4), card),
  };
}

export function useUsageInk(): UsageInk {
  const { colors, colorScheme } = useControlTheme();
  return usageInk(colors, colorScheme === "dark");
}
