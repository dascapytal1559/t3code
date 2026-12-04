import { createContext, type ReactNode } from "react";

/** Fork: the bottom slab's margin from the screen's sides and bottom edge. */
export const SLAB_INSET = 8;
/** Fork: the room between the slab's edge and the reply box it holds. */
export const SLAB_PADDING = 10;
export const SLAB_TOP_RADIUS = 30;
/** Follows the screen's corner from 8 pt inside it. */
export const SLAB_BOTTOM_RADIUS = 48;
/** Fork: the row of seats inside the slab. */
export const SEAT_ROW_HEIGHT = 60;
export const SEAT_WIDTH = 74;
export const SEAT_HEIGHT = 52;
/** The gap between the seat row's top and a seat's lens. */
export const SEAT_LENS_MARGIN = (SEAT_ROW_HEIGHT - SEAT_HEIGHT) / 2;
/** The slab's room under the seats, as the home indicator needs on a phone without one. */
const SEAT_ROW_MIN_BOTTOM = 32;

/**
 * Fork: how far the bottom nav reaches up from the window's bottom edge, the seats and the home
 * indicator strip under them.
 */
export function bottomNavHeight(bottomSafeArea: number): number {
  return SEAT_ROW_HEIGHT + seatRowBottom(bottomSafeArea);
}

/** Fork: the room under the seat row. */
export function seatRowBottom(bottomSafeArea: number): number {
  return Math.max(bottomSafeArea, SEAT_ROW_MIN_BOTTOM);
}

/**
 * Fork: the seats a thread screen draws under its reply box, in one slab with it; null where the
 * screen has no bottom nav.
 */
export const BottomNavContext = createContext<ReactNode>(null);
