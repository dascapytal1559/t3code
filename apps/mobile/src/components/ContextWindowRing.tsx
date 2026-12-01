import { StyleSheet } from "react-native";
import { Circle, Svg } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

const RADIUS = 9.75;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const colorOf = (style: ReturnType<typeof useResolveClassNames>) =>
  String((StyleSheet.flatten(style) as Record<string, unknown>).color ?? "transparent");

/** Fork: how full the context window is, drawn as on the desktop composer; red past 90%. */
export function ContextWindowRing(props: {
  readonly usedPercentage: number | null;
  readonly size: number;
}) {
  const track = colorOf(useResolveClassNames("text-foreground-muted/25"));
  const muted = colorOf(useResolveClassNames("text-foreground-muted"));
  const danger = colorOf(useResolveClassNames("text-danger-foreground"));
  const used = Math.max(0, Math.min(100, props.usedPercentage ?? 0));
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={RADIUS} fill="none" stroke={track} strokeWidth={3} />
      <Circle
        cx={12}
        cy={12}
        r={RADIUS}
        fill="none"
        stroke={used > 90 ? danger : muted}
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - used / 100)}
        transform="rotate(-90 12 12)"
      />
    </Svg>
  );
}
