import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { formSheetDetents } from "../../native/sheet-surface";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { fitSheetBottomInset, type FitSheetProps } from "./FitSheet.types";
import { ScreenContent } from "./ScreenContent";
export type { FitSheetProps } from "./FitSheet.types";

export function FitSheet({
  header,
  footer,
  avoidsKeyboard,
  fitsContent = false,
  children,
  contentContainerClassName = "gap-4 px-5 pt-2",
  contentContainerStyle,
  ...scrollProps
}: FitSheetProps) {
  const insets = useSafeAreaInsets();
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  return (
    <SheetContainer avoidsKeyboard={avoidsKeyboard}>
      {fitsContent ? <FittedDetent sheetTop={insets.top} contentHeight={contentHeight} /> : null}
      {header}
      <ScreenContent>
        <ScrollView
          {...scrollProps}
          nestedScrollEnabled
          contentContainerClassName={contentContainerClassName}
          contentInsetAdjustmentBehavior="automatic"
          className="flex-1"
          onContentSizeChange={(width, height) => {
            if (fitsContent) setContentHeight(height);
            scrollProps.onContentSizeChange?.(width, height);
          }}
          contentContainerStyle={[
            footer ? undefined : { paddingBottom: fitSheetBottomInset(insets.bottom) },
            contentContainerStyle,
          ]}
        >
          {children}
        </ScrollView>
        {footer ? (
          <View
            className="bg-sheet px-4 pt-3"
            style={{ paddingBottom: Math.max(insets.bottom, 16) }}
          >
            {footer}
          </View>
        ) : null}
      </ScreenContent>
    </SheetContainer>
  );
}

/**
 * iOS sheets hold a native stack, which can't size itself to its content, so the sheet sets its
 * first detent from the measured content instead. A custom detent is a fraction of the window's
 * safe area and excludes the sheet's bottom inset, which the content's scroll inset covers.
 */
function FittedDetent(props: { readonly sheetTop: number; readonly contentHeight: number | null }) {
  const window = useNativeLayoutMetrics();
  if (window === null || props.contentHeight === null || props.sheetTop === 0) return null;
  const maxDetent = window.height - window.safeArea.top - window.safeArea.bottom;
  const fraction = Math.ceil(((props.sheetTop + props.contentHeight) / maxDetent) * 1000) / 1000;
  return (
    <NativeStackScreenOptions
      options={{ sheetAllowedDetents: fraction < 1 ? formSheetDetents(fraction) : [1] }}
    />
  );
}

function SheetContainer(props: {
  readonly avoidsKeyboard?: boolean;
  readonly children: ReactNode;
}) {
  return props.avoidsKeyboard ? (
    <KeyboardAvoidingView
      automaticOffset
      behavior="padding"
      collapsable={false}
      className="flex-1 bg-sheet"
    >
      {props.children}
    </KeyboardAvoidingView>
  ) : (
    <View collapsable={false} className="flex-1 bg-sheet">
      {props.children}
    </View>
  );
}
