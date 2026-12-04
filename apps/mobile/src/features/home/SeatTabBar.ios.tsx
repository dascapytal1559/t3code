import { requireNativeView } from "expo";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import { View } from "react-native";

import { useControlTheme } from "../../components/ui/useControlTheme";
import { appAtomRegistry } from "../../state/atom-registry";
import { useFloatingWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { bottomNavHeightAtom } from "./bottom-nav-inset";
import type { SeatTab, SeatTabBarProps } from "./seat-tab-bar";

const NativeSeatTabBar = requireNativeView<
  ViewProps & {
    seats: ReadonlyArray<SeatTab>;
    selectedSeat: string | null;
    selectedColor: string;
    appearance: string;
    onSelect: (event: NativeSyntheticEvent<{ seat: string }>) => void;
    onMenuAction: (event: NativeSyntheticEvent<{ seat: string; action: string }>) => void;
    onBarLayout: (event: NativeSyntheticEvent<{ height: number }>) => void;
  }
>("T3NativeControls", "SeatTabBar");

/**
 * Fork: the bottom nav's seats in upstream's workspace tab bar, placed as `WorkspaceTabDock` places
 * it over an iPhone page: a floating bar on Liquid Glass, flush and full width before it.
 */
export function SeatTabBar(props: SeatTabBarProps) {
  const { colors, colorScheme } = useControlTheme();
  // The fork's floating dock margins: no compose button sits beside the bar.
  const compactInset = useFloatingWorkspaceTabs() ? 10 : 0;
  // UIKit loses accessible names when updating nil-titled items in place.
  const barKey = props.seats.map((seat) => seat.key).join(":");
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 128 }}
    >
      <NativeSeatTabBar
        key={barKey}
        seats={props.seats}
        selectedSeat={props.selectedSeat}
        selectedColor={colors["--color-primary"]}
        appearance={colorScheme}
        onSelect={({ nativeEvent }) => props.onSelect(nativeEvent.seat)}
        onMenuAction={({ nativeEvent }) => props.onMenuAction(nativeEvent.seat, nativeEvent.action)}
        onBarLayout={({ nativeEvent }) =>
          appAtomRegistry.set(bottomNavHeightAtom, nativeEvent.height)
        }
        style={{
          position: "absolute",
          bottom: 0,
          left: compactInset,
          right: compactInset,
          height: 128,
        }}
      />
    </View>
  );
}
