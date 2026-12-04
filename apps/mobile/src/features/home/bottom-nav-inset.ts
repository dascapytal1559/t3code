import { Atom } from "effect/reactivity";
import { createContext } from "react";

/**
 * Fork: how far the bottom nav reaches up from the window's bottom edge, home indicator strip
 * included, as UIKit last laid it out; null until it has. The bar's size is UIKit's, so it is read
 * rather than assumed.
 */
export const bottomNavHeightAtom = Atom.make<number | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:bottom-nav-height"),
);

/** Fork: the nav's reach above the home indicator strip before UIKit has laid it out. */
export const BOTTOM_NAV_FALLBACK_HEIGHT = 62;

/** Fork: true over a screen the bottom nav covers, so the screen's reply box sits above the nav. */
export const BottomNavInsetContext = createContext(false);
