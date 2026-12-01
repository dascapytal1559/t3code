import type { ReactNode } from "react";
import { View } from "react-native";

import { THREAD_LIST_V2_ROW_CONTENT_ORIGIN } from "./thread-list-v2-row-appearance";
import type { ThreadRowMetrics } from "./thread-list-v2-items";

// Fork: FirstMate's crew hangs under it as on the desktop sidebar. The guide line runs down the
// centre of the coordinator's project icon; a crewmate's card starts an icon's width past the
// card edge, and its elbow stops just short of the crewmate's own icon.
type Pane = "screen" | "sidebar";
type Metrics = Pick<ThreadRowMetrics, "projectIconSize" | "titleLineHeight">;

const ELBOW_GAP = 4;
const ELBOW_RADIUS = 6;

function crewTreeGeometry(pane: Pane, metrics: Metrics) {
  const origin = THREAD_LIST_V2_ROW_CONTENT_ORIGIN[pane];
  return {
    origin,
    lineX: origin.x + metrics.projectIconSize / 2 - 0.5,
    indent: metrics.projectIconSize,
    // Cards lead with the project icon, centred on the first line.
    elbowY: origin.y + metrics.titleLineHeight / 2,
  };
}

const lineClassName = (pane: Pane) =>
  pane === "sidebar" ? "bg-drawer-foreground-muted/40" : "bg-foreground-muted/40";
const elbowClassName = (pane: Pane) =>
  pane === "sidebar" ? "border-drawer-foreground-muted/40" : "border-foreground-muted/40";

/** Indents a crewmate's row under its coordinator and draws its piece of the guide line. */
export function ThreadListV2CrewBranch(props: {
  readonly last: boolean;
  readonly pane: Pane;
  readonly metrics: Metrics;
  readonly children: ReactNode;
}) {
  const { origin, lineX, indent, elbowY } = crewTreeGeometry(props.pane, props.metrics);
  return (
    <View style={{ paddingLeft: indent }}>
      {props.children}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          bottom: 0,
          width: indent + origin.x - ELBOW_GAP,
        }}
      >
        {/* Trunk and curve never overlap: the line is translucent, so a doubled stretch darkens. */}
        <View
          className={lineClassName(props.pane)}
          style={{
            position: "absolute",
            left: lineX,
            top: 0,
            width: 1,
            ...(props.last ? { height: elbowY - ELBOW_RADIUS } : { bottom: 0 }),
          }}
        />
        <View
          className={elbowClassName(props.pane)}
          style={{
            position: "absolute",
            left: lineX,
            right: 0,
            top: elbowY - ELBOW_RADIUS,
            height: ELBOW_RADIUS,
            borderLeftWidth: 1,
            borderBottomWidth: 1,
            borderBottomLeftRadius: ELBOW_RADIUS,
          }}
        />
      </View>
    </View>
  );
}
