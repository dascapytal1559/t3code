import { useState } from "react";
import { I18nManager, StyleSheet, View } from "react-native";
import Animated, { FadeOut, ReduceMotion } from "react-native-reanimated";

import { heldSelectionAtSize, type HeldSelection } from "../lib/heldSelection";

const MARK_EXITING = FadeOut.duration(160).reduceMotion(ReduceMotion.System);

/**
 * Fork: keeps a cited selection marked over its text, in the colour CiteComposer's border wears
 * while it takes the quote's comment: the theme's focus colour, blue by default. Fills its parent,
 * which must be the view the selection was read in.
 */
export function HeldSelectionMarks(props: { readonly held: HeldSelection }) {
  // Its own layout says how big the block is now; a block that reflowed marks nothing.
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const rects = heldSelectionAtSize(props.held, size);
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
      exiting={MARK_EXITING}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize({ width, height });
      }}
    >
      {rects?.map((rect) => (
        <View
          key={`${rect.x}:${rect.y}`}
          className="bg-focus/32"
          style={[
            styles.mark,
            // Rects are measured from the left; React Native swaps left and right in RTL.
            I18nManager.isRTL ? { right: rect.x } : { left: rect.x },
            { top: rect.y, width: rect.width, height: rect.height },
          ]}
        />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  mark: { position: "absolute", borderRadius: 3 },
});
