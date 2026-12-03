import type { BoxBand } from "@t3tools/client-runtime/usage-breakdowns";
import { View } from "react-native";

import { shareBarSegments } from "./usageBreakdownRows";

export const SHARE_BAR_HEIGHT = 8;

/** The colour bar: segments meet edge to edge, and the bar clips them to its rounded ends. */
export function UsageShareBar({
  bands,
  metric,
}: {
  readonly bands: readonly BoxBand[];
  readonly metric: "cost" | "tokens";
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="flex-row overflow-hidden rounded-[2px]"
      style={{ height: SHARE_BAR_HEIGHT }}
    >
      {/* Destructured: the worklets Babel plugin takes `.value` in a style for a shared value. */}
      {shareBarSegments(bands, metric).map(({ key, value, color }) => (
        <View key={key} style={{ flexGrow: value, flexBasis: 0, backgroundColor: color }} />
      ))}
    </View>
  );
}
