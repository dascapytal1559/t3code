import { createContext } from "react";

/** What a custom title, which RN sizes itself, needs to know of the native bar around it. */
export const HeaderItemsContext = createContext<{
  /** Width the bar's own buttons and margins take beside the title. */
  readonly width: number;
  /** Where the title's leading edge sits: after the margin and any leading items. */
  readonly titleStart: number;
} | null>(null);

/** UIKit keeps this gap between a custom title and the bar's buttons on each side. */
export const HEADER_TITLE_GAP = 12;
