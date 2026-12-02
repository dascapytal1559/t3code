import { darkLightness, type UsageSplitColor } from "@t3tools/client-runtime/usage-split-palette";

/** A split colour as CSS: oklch for each theme, a grey as the foreground mixed over the background. */
export function usageSplitCss(color: UsageSplitColor): string {
  return "ink" in color
    ? `color-mix(in oklab, var(--foreground) ${color.ink}%, var(--background))`
    : `light-dark(oklch(${color.lightness} ${color.chroma} ${color.hue}), oklch(${darkLightness(color.lightness)} ${color.chroma} ${color.hue}))`;
}
