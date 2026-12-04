import type { ComponentProps, ReactNode } from "react";
import { View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";

import { COMPOSER_BOTTOM_GUTTER } from "../../components/ComposerSurface";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";
import {
  SEAT_LENS_MARGIN,
  SLAB_BOTTOM_RADIUS,
  SLAB_INSET,
  SLAB_PADDING,
  SLAB_TOP_RADIUS,
} from "./bottom-nav-inset";

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

/** Fork: how far the slab's bottom edge stays above the keyboard. */
const SLAB_KEYBOARD_GAP = 6;

/**
 * Fork: how much less a reply box in the slab rises with the keyboard than its bottom inset, so
 * the slab ends just above the keyboard with the box `SLAB_PADDING` inside it.
 */
export const SLAB_KEYBOARD_LIFT = SLAB_PADDING + SLAB_KEYBOARD_GAP - COMPOSER_BOTTOM_GUTTER;

const SLAB_SHAPE = {
  borderTopLeftRadius: SLAB_TOP_RADIUS,
  borderTopRightRadius: SLAB_TOP_RADIUS,
  borderBottomLeftRadius: SLAB_BOTTOM_RADIUS,
  borderBottomRightRadius: SLAB_BOTTOM_RADIUS,
};

function SlabGlass(props: {
  readonly style: ComponentProps<typeof Animated.View>["style"];
  readonly shapeStyle?: ComponentProps<typeof Animated.View>["style"];
}) {
  const { colorScheme } = useControlTheme();
  // A layer shadow would be cut from the glass's square backdrop; a box shadow follows the corners.
  const boxShadow = `0 6px 28px rgba(0, 0, 0, ${colorScheme === "dark" ? 0.35 : 0.15})`;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: "absolute", left: SLAB_INSET, right: SLAB_INSET, boxShadow },
        SLAB_SHAPE,
        props.shapeStyle,
        props.style,
      ]}
    >
      <AnimatedGlassSurface
        chrome="none"
        glassEffectStyle="regular"
        tintColor="transparent"
        fallbackClassName="border border-composer-border"
        style={[{ flex: 1 }, SLAB_SHAPE, props.shapeStyle]}
      >
        {null}
      </AnimatedGlassSurface>
    </Animated.View>
  );
}

/**
 * Fork: the iPhone's bottom nav, the seats at the window's bottom edge. With `glass` it draws its
 * own slab; without, it sits in the slab a thread's reply box draws. The seats fade as the keyboard
 * rises over them.
 */
export function BottomSlab(props: { readonly glass: boolean; readonly children: ReactNode }) {
  const { progress } = useReanimatedKeyboardAnimation();
  const fade = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: props.glass ? SLAB_PADDING - SEAT_LENS_MARGIN : 0,
      }}
    >
      {props.glass ? <SlabGlass style={{ top: 0, bottom: SLAB_INSET }} /> : null}
      <Animated.View pointerEvents="box-none" style={fade}>
        {props.children}
      </Animated.View>
    </View>
  );
}

/**
 * Fork: the slab's glass behind a thread's reply box, reaching down behind the seats. With the
 * keyboard up the seats are gone, so it ends just under the box. Fills the box's slot, whose bottom
 * pads `bottomInset` for the seats.
 */
export function ComposerSlabGlass(props: { readonly bottomInset: number }) {
  const { progress } = useReanimatedKeyboardAnimation();
  const keyboardBottom = props.bottomInset - SLAB_KEYBOARD_LIFT + SLAB_KEYBOARD_GAP;
  const reach = useAnimatedStyle(() => ({
    bottom: interpolate(progress.value, [0, 1], [SLAB_INSET, keyboardBottom]),
  }));
  const shape = useAnimatedStyle(() => {
    const radius = interpolate(progress.value, [0, 1], [SLAB_BOTTOM_RADIUS, SLAB_TOP_RADIUS]);
    return { borderBottomLeftRadius: radius, borderBottomRightRadius: radius };
  });
  return <SlabGlass style={[{ top: 0 }, reach]} shapeStyle={shape} />;
}
