import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../components/ui/useControlTheme", () => ({ useControlTheme: vi.fn() }));

import {
  getMobileThemeVariables,
  MOBILE_THEME_IDS,
  themeColorContrastRatio,
} from "../../lib/mobileTheme";
import { usageInk } from "./usageInk";

const themes = MOBILE_THEME_IDS.filter((id) => id !== "material-you").flatMap((id) =>
  (["light", "dark"] as const).map((appearance) => ({
    name: `${id} ${appearance}`,
    appearance,
    colors: getMobileThemeVariables(id, appearance),
  })),
);

describe("usageInk", () => {
  it.each(themes)("keeps the switch's unchosen labels readable on its track in $name", (theme) => {
    const ink = usageInk(theme.colors, theme.appearance === "dark");
    expect(themeColorContrastRatio(ink.trackLabel, ink.track)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)("keeps the faintest figure readable on the card in $name", (theme) => {
    const ink = usageInk(theme.colors, theme.appearance === "dark");
    expect(
      themeColorContrastRatio(ink.emphasis(0), theme.colors["--color-card"]),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)("draws the tree's lines in one solid colour in $name", (theme) => {
    expect(usageInk(theme.colors, theme.appearance === "dark").tree).toMatch(/^#[\da-f]{6}$/);
  });

  it("falls back to the default theme's text and page when a theme's are not plain colours", () => {
    const ink = usageInk(
      {
        "--color-foreground": "platform-label",
        "--color-screen": "platform-background",
        "--color-card": "platform-card",
        "--color-foreground-muted": "platform-secondary",
      },
      false,
    );
    expect(ink.paint({ ink: 100 })).toBe("#27272a");
    expect(ink.thumb).toBe("#fcfcfc");
    // 40% of the fallback text over the fallback page.
    expect(ink.tree).toBe("#a7a7a8");
  });
});
