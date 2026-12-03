import { createContext } from "react";

/** Fork: the bottom nav's row, without the home indicator's strip under it. */
export const BOTTOM_NAV_HEIGHT = 50;

/** Fork: true over a screen the bottom nav covers, so the screen's reply box sits above the nav. */
export const BottomNavInsetContext = createContext(false);
