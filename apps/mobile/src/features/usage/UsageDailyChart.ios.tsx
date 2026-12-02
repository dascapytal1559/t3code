import { Chart, Host, type ChartDataPoint } from "@expo/ui/swift-ui";
import { frame } from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import { View } from "react-native";

import { buildChartDays } from "./usageChartData";
import type { UsageDailyChartProps } from "./UsageDailyChart";

export function UsageDailyChart({ days, series, valueAt, height }: UsageDailyChartProps) {
  const [width, setWidth] = useState(0);
  // Empty bands add nothing to a bar; a day with none keeps one zero point to hold its place.
  const data: ChartDataPoint[] = buildChartDays(days, series, valueAt).flatMap((day) => {
    const values = day.values.filter((entry) => entry.value > 0);
    return values.length === 0
      ? [{ x: day.day, y: 0 }]
      : values.map((entry) => ({ x: day.day, y: entry.value, color: entry.color }));
  });
  // Past three months SwiftUI's gaps would leave hairline bars, so each bar takes its whole day.
  const barStyle =
    days.length > 90 && width > 0
      ? { cornerRadius: 0, width: width / days.length }
      : { cornerRadius: 2 };

  return (
    <View style={{ height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Host style={{ height, width: "100%" }}>
        <Chart
          type="bar"
          data={data}
          animate
          showGrid={false}
          barStyle={barStyle}
          modifiers={[frame({ height })]}
        />
      </Host>
    </View>
  );
}
