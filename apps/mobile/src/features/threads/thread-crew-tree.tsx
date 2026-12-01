import { useGT, useMessages, msg } from "gt-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  THREAD_LIST_V2_ROW_CONTENT_ORIGIN,
  THREAD_LIST_V2_ROW_DIVIDERS,
} from "./thread-list-v2-row-appearance";
import type { ThreadRowMetrics } from "./thread-list-v2-items";

// Fork: FirstMate's crew hangs under it as on the desktop sidebar. The guide line runs down the
// centre of the coordinator's project icon; a crewmate's card starts an icon's width past the
// card edge, and its elbow stops just short of the crewmate's own icon.
type Pane = "screen" | "sidebar";
type Metrics = Pick<ThreadRowMetrics, "projectIconSize" | "titleLineHeight">;

const TOGGLE_HEIGHT = 30;
const CHEVRON_BOX = 12;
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

/**
 * Folds or unfolds a coordinator's crew, right under its card. Folded, it still says how many
 * crewmates are waiting for the user, in the orange their cards use.
 */
export const ThreadListV2CrewToggle = memo(function ThreadListV2CrewToggle(props: {
  readonly coordinatorKey: string;
  readonly count: number;
  readonly needsUser: number;
  readonly expanded: boolean;
  readonly showTrailingDivider: boolean;
  readonly pane: Pane;
  readonly metrics: Metrics;
  readonly onToggle: (coordinatorKey: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { lineX } = crewTreeGeometry(props.pane, props.metrics);
  const sidebarPane = props.pane === "sidebar";
  const countLabel = gt("{count, plural, one {{count} worker} other {{count} workers}}", {
    count: props.count,
  });
  const needsUserLabel =
    !props.expanded && props.needsUser > 0
      ? gt("{count, plural, one {{count} needs you} other {{count} need you}}", {
          count: props.needsUser,
        })
      : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={needsUserLabel === null ? countLabel : `${countLabel}, ${needsUserLabel}`}
      accessibilityHint={m(
        props.expanded ? msg("Folds away these workers.") : msg("Shows these workers."),
      )}
      accessibilityState={{ expanded: props.expanded }}
      onPress={() => props.onToggle(props.coordinatorKey)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View
        className="flex-row items-center gap-2"
        style={{ minHeight: TOGGLE_HEIGHT, paddingLeft: lineX + 0.5 - CHEVRON_BOX / 2 }}
      >
        <View style={{ width: CHEVRON_BOX, alignItems: "center" }}>
          <SymbolView
            name={props.expanded ? "chevron.down" : "chevron.right"}
            size={10}
            tintColorClassName={
              sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-tertiary"
            }
            type="monochrome"
            weight="semibold"
          />
        </View>
        <Text
          className={cn(
            "text-xs font-t3-medium tabular-nums",
            sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-tertiary",
          )}
        >
          {countLabel}
        </Text>
        {needsUserLabel === null ? null : (
          <Text className="text-xs font-t3-bold text-adaptive-orange-600-400">
            {needsUserLabel}
          </Text>
        )}
      </View>
      {props.expanded ? (
        <View
          pointerEvents="none"
          className={lineClassName(props.pane)}
          style={{
            position: "absolute",
            left: lineX,
            top: TOGGLE_HEIGHT / 2 + 7,
            bottom: 0,
            width: 1,
          }}
        />
      ) : null}
      {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider && !sidebarPane ? (
        <View className="ml-5 h-px bg-border-subtle" />
      ) : null}
    </Pressable>
  );
});
