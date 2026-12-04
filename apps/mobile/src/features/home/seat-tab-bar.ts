/** Fork: one seat of the bottom nav, as upstream's tab bar draws it (T3SeatTabBarView.swift). */
export interface SeatTab {
  readonly key: string;
  readonly accessibilityLabel: string;
  /** An SF Symbol in the bar's tint, as upstream's tabs. */
  readonly symbol?: string;
  /** Or an agent's letter on a tile of its own colour. */
  readonly letter?: string;
  readonly letterColor?: string;
  /** The agent's status, as a dot on its tile's corner. */
  readonly dotColor?: string;
  /** Shown on a long press. */
  readonly menu: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly image?: string;
  }>;
}

export interface SeatTabBarProps {
  readonly seats: ReadonlyArray<SeatTab>;
  readonly selectedSeat: string | null;
  readonly onSelect: (seat: string) => void;
  readonly onMenuAction: (seat: string, action: string) => void;
}
