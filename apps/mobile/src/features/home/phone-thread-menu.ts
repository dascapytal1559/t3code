import type { AppBarMenuItem } from "../../components/ui/AppBar.types";

/** Fork: which seat of the iPhone's bottom nav shows as the current page, if any. */
export type BottomNavCurrent =
  | "workers"
  | "usage"
  | "settings"
  | { readonly threadKey: string }
  | null;

/** Fork: the agents with a seat of their own; the rest are in a thread's options menu. */
export const BOTTOM_NAV_AGENT_SEATS = 2;

/**
 * Fork: an agent seat left empty holds Workers. Without it, a phone with no pinned agents could
 * leave the Workers page for Usage or Settings and find no way back.
 */
export function bottomNavShowsWorkersSeat(agentCount: number): boolean {
  return agentCount < BOTTOM_NAV_AGENT_SEATS;
}

export function bottomNavSelectedSeat(
  current: BottomNavCurrent,
  seatedThreadKeys: ReadonlyArray<string>,
): BottomNavCurrent {
  if (current === null || typeof current === "string") return current;
  return seatedThreadKeys.includes(current.threadKey) ? current : null;
}

export interface PhoneAlertMenuInput {
  readonly title: string;
  readonly on: boolean;
  readonly onPress: () => void;
}

/** Fork: "Alert my phone" in a thread's options menu, checked while the thread alerts. */
export function phoneAlertMenuItem(input: PhoneAlertMenuInput): AppBarMenuItem {
  return {
    id: "phone-alert",
    title: input.title,
    icon: "iphone",
    selected: input.on,
    onPress: input.onPress,
  };
}

/**
 * Fork: an iPhone thread's options menu without a home, top right. It holds what the bottom nav's
 * More used to: ending voice mode, the thread's own tools, Alert my phone and Unpin, then the places the nav has
 * no seat for (Workers and the agents past the nav's two). A coordinator's thread leaves Workers
 * out: its bar's workers mini-map opens them.
 */
export function phoneThreadMenuItems(input: {
  readonly endVoiceMode: {
    readonly title: string;
    readonly subtitle: string | undefined;
    readonly onPress: () => void;
  } | null;
  /** The thread's files and terminal. */
  readonly tools: ReadonlyArray<AppBarMenuItem>;
  readonly unpin: { readonly title: string; readonly onPress: () => void } | null;
  readonly phoneAlert: PhoneAlertMenuInput | null;
  readonly workers: { readonly title: string; readonly onPress: () => void } | null;
  readonly agents: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly selected: boolean;
    readonly onPress: () => void;
  }>;
}): AppBarMenuItem[] {
  const thread: AppBarMenuItem[] = [
    ...input.tools,
    ...(input.phoneAlert ? [phoneAlertMenuItem(input.phoneAlert)] : []),
    ...(input.unpin
      ? [{ id: "unpin", title: input.unpin.title, icon: "pin.slash", onPress: input.unpin.onPress }]
      : []),
  ];
  const places: AppBarMenuItem[] = [
    ...(input.workers
      ? [
          {
            id: "workers",
            title: input.workers.title,
            icon: "person.2",
            onPress: input.workers.onPress,
          },
        ]
      : []),
    ...input.agents.map((agent) => ({
      id: `agent:${agent.key}`,
      title: agent.title,
      icon: "text.bubble",
      selected: agent.selected,
      onPress: agent.onPress,
    })),
  ];
  return [
    ...(input.endVoiceMode
      ? [
          {
            id: "end-voice-mode",
            title: input.endVoiceMode.title,
            subtitle: input.endVoiceMode.subtitle,
            icon: "headphones",
            onPress: input.endVoiceMode.onPress,
          },
        ]
      : []),
    ...(thread.length > 0 ? [{ id: "thread", inline: true, items: thread }] : []),
    ...(places.length > 0 ? [{ id: "places", inline: true, items: places }] : []),
  ];
}
