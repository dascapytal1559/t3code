import type { ReactNode } from "react";
import { useEffect } from "react";
import { View } from "react-native";

import { useComposerDock } from "../../components/ComposerSurface";
import { useComposerPopoverHost } from "./ComposerPopoverHost";

const COMPOSER_GAP = 8;

export function ComposerPopoverAnchor(props: {
  readonly children: ReactNode;
  /** For content that is not interactive: touches around and on it reach what is underneath. */
  readonly passthrough?: boolean;
}) {
  const popoverHeight = useComposerPopoverHost()?.popoverHeight;
  const dock = useComposerDock();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets the popover host's shared height value when the anchor unmounts
  useEffect(
    () => () => {
      popoverHeight?.set(0);
    },
    [popoverHeight],
  );
  return (
    <View
      pointerEvents={props.passthrough ? "none" : undefined}
      className="absolute inset-x-0 bottom-full z-10"
      style={{ marginBottom: COMPOSER_GAP + dock.paddingTop - dock.surfaceTop }}
      onLayout={(event) => {
        popoverHeight?.set(event.nativeEvent.layout.height);
      }}
    >
      {props.children}
    </View>
  );
}
