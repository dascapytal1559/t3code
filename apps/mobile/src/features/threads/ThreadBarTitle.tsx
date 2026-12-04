import { type ReactNode, use, useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";

import { HEADER_TITLE_GAP, HeaderItemsContext } from "../../native/header-items";

// The space kept between the name and the centred item.
const CENTER_GAP = 8;

/**
 * Fork: an iPhone thread's bar title drawn in place of the native one: the name at the leading
 * edge, where UIKit's own title sits, and an optional item centred on the screen rather than in
 * the space the bar's buttons leave.
 */
export function ThreadBarTitle(props: { readonly heading: string; readonly center?: ReactNode }) {
  const { width: windowWidth } = useWindowDimensions();
  const bar = use(HeaderItemsContext);
  const width = Math.max(0, windowWidth - (bar?.width ?? 160) - 2 * HEADER_TITLE_GAP);
  const centerX = windowWidth / 2 - (bar?.titleStart ?? 16);
  const [centerWidth, setCenterWidth] = useState(0);
  return (
    <View className="h-11 justify-center" style={{ width }}>
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        className="text-foreground"
        // The native title's own style, which keeps the system font.
        style={[
          { fontSize: 18, fontWeight: "800" },
          props.center ? { maxWidth: Math.max(0, centerX - centerWidth / 2 - CENTER_GAP) } : null,
        ]}
      >
        {props.heading}
      </Text>
      {props.center ? (
        <View
          className="absolute inset-y-0 justify-center"
          style={{ left: centerX - centerWidth / 2 }}
          onLayout={(event) => setCenterWidth(event.nativeEvent.layout.width)}
        >
          {props.center}
        </View>
      ) : null}
    </View>
  );
}
