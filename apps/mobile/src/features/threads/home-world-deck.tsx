import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  Path,
  Pattern,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { AgentIcon } from "./AgentIcon";
import { HomeAgentPressable, homeAgentKey, useHomeAgent, type HomeAgentsProps } from "./home-agent";
import { resolveDeckGrid, worldGridRows, worldSeat } from "./home-world-layout";
import { ThreadRowStatus } from "./thread-list-v2-items";
import {
  countThreadListV2CrewStates,
  type ThreadListV2Agent,
  type ThreadListV2CrewState,
} from "./threadListV2";

interface DeckPalette {
  readonly screen: string;
  readonly ink: string;
  readonly muted: string;
  readonly work: string;
  readonly you: string;
  readonly youSoft: string;
}

const colorOf = (
  style: ReturnType<typeof useResolveClassNames>,
  key: "color" | "backgroundColor",
) => String((StyleSheet.flatten(style) as Record<string, unknown>)[key] ?? "transparent");

/** The deck is drawn in the theme's own colours, so every theme has a deck. */
function useDeckPalette(): DeckPalette {
  return {
    screen: colorOf(useResolveClassNames("bg-screen"), "backgroundColor"),
    ink: colorOf(useResolveClassNames("text-foreground"), "color"),
    muted: colorOf(useResolveClassNames("text-foreground-muted"), "color"),
    work: colorOf(useResolveClassNames("text-primary"), "color"),
    you: colorOf(useResolveClassNames("text-warning-foreground"), "color"),
    youSoft: colorOf(useResolveClassNames("bg-warning"), "backgroundColor"),
  };
}

const CORE_RING = 72;
const CORE_HEX = 50;
const CORE_Y = 12 + CORE_RING;
const BUS_Y = CORE_Y + 84;
const HORIZONTAL_PADDING = 20;

function hexagon(radius: number) {
  const points = Array.from({ length: 6 }, (_, corner) => {
    const angle = Math.PI / 6 + (corner * Math.PI) / 3;
    return `${(radius * Math.cos(angle)).toFixed(1)} ${(radius * Math.sin(angle)).toFixed(1)}`;
  });
  return `M${points.join(" L")} Z`;
}

/**
 * One unit: working is filled with activity bars, waiting is dashed and paused, and one holding
 * something for the user is soft amber with a speech mark. The glyphs carry the state without
 * the colour.
 */
function DeckUnit(props: {
  readonly state: ThreadListV2CrewState;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly palette: DeckPalette;
  readonly glyph?: boolean;
}) {
  const { state, x, y, size, palette } = props;
  const scale = size / 52;
  const box = { x: x - size / 2, y: y - size / 2, width: size, height: size, rx: 12 * scale };
  const glyph = props.glyph === false ? null : `translate(${x} ${y}) scale(${scale})`;
  if (state === "working") {
    return (
      <G>
        <Rect {...box} fill={palette.work} fillOpacity={0.14} />
        <Rect {...box} fill="none" stroke={palette.work} strokeWidth={1.6} />
        {glyph ? (
          <G transform={glyph} fill={palette.work}>
            <Rect x={-11} y={-2} width={5} height={12} rx={1.5} />
            <Rect x={-2.5} y={-11} width={5} height={21} rx={1.5} />
            <Rect x={6} y={-6} width={5} height={16} rx={1.5} />
          </G>
        ) : null}
      </G>
    );
  }
  if (state === "waiting") {
    return (
      <G>
        <Rect
          {...box}
          fill={palette.screen}
          stroke={palette.muted}
          strokeWidth={1.4}
          strokeDasharray={[4 * scale, 4 * scale]}
        />
        {glyph ? (
          <G transform={glyph} fill={palette.muted}>
            <Rect x={-7} y={-8} width={4.5} height={16} rx={1.5} />
            <Rect x={2.5} y={-8} width={4.5} height={16} rx={1.5} />
          </G>
        ) : null}
      </G>
    );
  }
  return (
    <G>
      <Rect {...box} fill={palette.youSoft} stroke={palette.you} strokeWidth={1.6} />
      {glyph ? (
        <Path
          transform={glyph}
          d="M-10 -10 h20 a3 3 0 0 1 3 3 v10 a3 3 0 0 1 -3 3 h-11 l-6 5.5 v-5.5 h-3 a3 3 0 0 1 -3 -3 v-10 a3 3 0 0 1 3 -3 z"
          fill="none"
          stroke={palette.you}
          strokeWidth={1.9}
          strokeLinejoin="round"
        />
      ) : null}
    </G>
  );
}

/** Three counts in one weight: none of the three is drawn louder than the others. */
function DeckCounts(props: {
  readonly counts: Readonly<Record<ThreadListV2CrewState, number>>;
  readonly palette: DeckPalette;
}) {
  const gt = useGT();
  const captions: ReadonlyArray<readonly [ThreadListV2CrewState, string]> = [
    ["working", gt("working", { $context: "caption after a count of workers" })],
    ["waiting", gt("waiting", { $context: "caption after a count of workers" })],
    ["forYou", gt("for you", { $context: "caption after a count of workers holding something" })],
  ];
  return (
    <View
      className="flex-row justify-between"
      accessible
      accessibilityLabel={gt("{working} working, {waiting} waiting, {forYou} for you", {
        working: props.counts.working,
        waiting: props.counts.waiting,
        forYou: props.counts.forYou,
      })}
    >
      {captions.map(([state, caption]) => (
        <View key={state} className="flex-row items-baseline gap-1.5">
          <View className="self-center">
            <Svg width={16} height={16}>
              <DeckUnit state={state} x={8} y={8} size={14} palette={props.palette} glyph={false} />
            </Svg>
          </View>
          <Text className="text-3xl font-t3-bold text-foreground">{props.counts[state]}</Text>
          <Text className="text-sm text-foreground-muted">{caption}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Fork: the home as a command deck. A coordinator is a core with its workers as a unit grid
 * wired to it; any other agent is a single unit wired to nothing. Workers have no names here.
 */
export function HomeWorldDeck(props: HomeAgentsProps & { readonly onPressWorkers: () => void }) {
  const gt = useGT();
  const palette = useDeckPalette();
  const [width, setWidth] = useState(0);
  const counts = countThreadListV2CrewStates(
    props.agents.flatMap((agent) => (agent.coordinator ? agent.crewStates : [])),
  );
  const hasCoordinator = props.agents.some((agent) => agent.coordinator);
  return (
    <View
      className="gap-4 pb-3 pt-3"
      style={{ paddingHorizontal: HORIZONTAL_PADDING }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width - HORIZONTAL_PADDING * 2)}
    >
      <Text
        className="font-mono text-[10.5px] uppercase text-foreground-muted"
        style={{ letterSpacing: 1.6 }}
      >
        {gt("Home · Command", { $context: "heading of the home screen drawn as a command deck" })}
      </Text>
      {hasCoordinator ? <DeckCounts counts={counts} palette={palette} /> : null}
      {width > 0
        ? props.agents.map((agent) => {
            const shared = {
              agent,
              palette,
              project: props.projectOf(agent.thread),
              selected: homeAgentKey(agent) === props.selectedThreadKey,
              pinningSupported: props.pinningSupported(agent.thread),
              onSelectThread: props.onSelectThread,
              onUnpinThread: props.onUnpinThread,
            };
            return agent.coordinator ? (
              <DeckFormation
                key={homeAgentKey(agent)}
                {...shared}
                width={width}
                onPressWorkers={props.onPressWorkers}
              />
            ) : (
              <DeckSingle key={homeAgentKey(agent)} {...shared} />
            );
          })
        : null}
    </View>
  );
}

interface DeckAgentProps {
  readonly agent: ThreadListV2Agent;
  readonly palette: DeckPalette;
  readonly project: EnvironmentProject | null;
  readonly selected: boolean;
  readonly pinningSupported: boolean;
  readonly onSelectThread: HomeAgentsProps["onSelectThread"];
  readonly onUnpinThread: HomeAgentsProps["onUnpinThread"];
}

function DeckFormation(
  props: DeckAgentProps & { readonly width: number; readonly onPressWorkers: () => void },
) {
  const gt = useGT();
  const { agent, palette, width } = props;
  const presentation = useHomeAgent(agent, props.project);
  const crew = agent.crewStates;
  const grid = resolveDeckGrid(crew.length);
  const rows = worldGridRows(grid, crew.length);
  const centre = width / 2;
  const firstRowY = BUS_Y + 26 + grid.size / 2;
  const height =
    rows === 0 ? CORE_Y + CORE_RING + 12 : firstRowY + (rows - 1) * grid.pitch + grid.size / 2 + 16;
  const seats = crew.map((_, index) => worldSeat(grid, index));
  const busColumns = Math.min(crew.length, grid.columns);
  const busLeft = centre + Math.min(0, worldSeat(grid, 0).x);
  const busRight = centre + Math.max(0, worldSeat(grid, busColumns - 1).x);
  const counts = countThreadListV2CrewStates(crew);
  const sideWidth = centre - CORE_RING - 14;
  const corner = 14;
  const frame = `M4 ${corner} V0.7 H${4 + corner} M${width - 4 - corner} 0.7 H${width - 4} V${corner} M${width - 4} ${height - corner} V${height - 0.7} H${width - 4 - corner} M${4 + corner} ${height - 0.7} H4 V${height - corner}`;
  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height} style={{ position: "absolute" }} accessible={false}>
        <Defs>
          <Pattern id="deck-dots" width={26} height={26} patternUnits="userSpaceOnUse">
            <Circle cx={13} cy={13} r={1} fill={palette.ink} fillOpacity={0.13} />
          </Pattern>
          <RadialGradient id="deck-glow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={palette.work} stopOpacity={0.2} />
            <Stop offset="1" stopColor={palette.work} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={4} width={width - 8} height={height} fill="url(#deck-dots)" />
        <Circle cx={centre} cy={CORE_Y} r={CORE_Y} fill="url(#deck-glow)" />
        <Path
          d={frame}
          fill="none"
          stroke={palette.ink}
          strokeOpacity={0.22}
          strokeWidth={1.4}
          strokeLinecap="round"
        />
        <Circle
          cx={centre}
          cy={CORE_Y}
          r={62}
          fill="none"
          stroke={palette.ink}
          strokeOpacity={0.22}
          strokeDasharray={[2, 5]}
        />
        <G stroke={palette.ink} strokeOpacity={0.22} strokeWidth={1.2}>
          {Array.from({ length: 24 }, (_, tick) => {
            const angle = (tick * Math.PI) / 12;
            const inner = tick % 6 === 0 ? 65 : 68;
            return (
              <Line
                key={tick}
                x1={centre + inner * Math.cos(angle)}
                y1={CORE_Y + inner * Math.sin(angle)}
                x2={centre + CORE_RING * Math.cos(angle)}
                y2={CORE_Y + CORE_RING * Math.sin(angle)}
              />
            );
          })}
        </G>
        <Path
          d={hexagon(CORE_HEX)}
          transform={`translate(${centre} ${CORE_Y})`}
          fill={palette.screen}
          stroke={palette.work}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      </Svg>
      <View className="absolute left-0 right-0 top-0" style={{ height: CORE_Y + CORE_RING }}>
        <HomeAgentPressable
          agent={agent}
          presentation={presentation}
          selected={props.selected}
          pinningSupported={props.pinningSupported}
          onSelectThread={props.onSelectThread}
          onUnpinThread={props.onUnpinThread}
          style={({ pressed }) => ({
            width,
            height: CORE_Y + CORE_RING,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <View
            className="absolute items-center justify-center"
            style={{ left: centre - 28, top: CORE_Y - 28, width: 56, height: 56 }}
          >
            <AgentIcon heading={presentation.heading} project={props.project} size="tile" />
          </View>
          <View
            className="absolute justify-center"
            style={{ left: 8, top: CORE_Y - 24, height: 48, width: sideWidth }}
          >
            <Text className="text-lg font-t3-medium text-foreground" numberOfLines={1}>
              {presentation.heading}
            </Text>
            <Text
              className="font-mono text-[10px] uppercase text-foreground-muted"
              style={{ letterSpacing: 1.4 }}
              numberOfLines={1}
            >
              {gt("Orchestrator", { $context: "an agent that directs worker agents" })}
            </Text>
          </View>
        </HomeAgentPressable>
        {presentation.statusValue ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="absolute items-end justify-center"
            style={{ right: 8, top: CORE_Y - 24, height: 48, width: sideWidth }}
          >
            <ThreadRowStatus
              environmentId={agent.thread.environmentId}
              selected={false}
              value={presentation.statusValue}
            />
          </View>
        ) : null}
      </View>
      {rows > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt(
            "Workers: {working} working, {waiting} waiting, {forYou} for you",
            { working: counts.working, waiting: counts.waiting, forYou: counts.forYou },
          )}
          onPress={props.onPressWorkers}
          className="absolute left-0"
          style={({ pressed }) => ({
            top: CORE_Y + CORE_HEX,
            width,
            height: height - CORE_Y - CORE_HEX,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Svg width={width} height={height - CORE_Y - CORE_HEX} accessible={false}>
            <G transform={`translate(0 ${-CORE_Y - CORE_HEX})`}>
              <G fill="none" stroke={palette.ink} strokeOpacity={0.24} strokeWidth={1.6}>
                <Path d={`M${centre} ${CORE_Y + 54} V${BUS_Y} M${busLeft} ${BUS_Y} H${busRight}`} />
                {seats.map((seat, index) => {
                  const above = index < grid.columns ? BUS_Y : firstRowY + seat.y - grid.pitch;
                  const from = index < grid.columns ? above : above + grid.size / 2;
                  return (
                    <Path
                      key={`${seat.x}:${seat.y}`}
                      d={`M${centre + seat.x} ${from} V${firstRowY + seat.y - grid.size / 2}`}
                    />
                  );
                })}
              </G>
              <G fill={palette.screen} stroke={palette.muted} strokeWidth={1.4}>
                <Circle cx={centre} cy={CORE_Y + 54} r={3} />
                {seats.slice(0, busColumns).map((seat) => (
                  <Circle key={seat.x} cx={centre + seat.x} cy={BUS_Y} r={3} />
                ))}
              </G>
              {seats.map((seat, index) => (
                <DeckUnit
                  key={`${seat.x}:${seat.y}`}
                  state={crew[index] ?? "waiting"}
                  x={centre + seat.x}
                  y={firstRowY + seat.y}
                  size={grid.size}
                  palette={palette}
                />
              ))}
            </G>
          </Svg>
        </Pressable>
      ) : null}
    </View>
  );
}

function DeckSingle(props: DeckAgentProps) {
  const gt = useGT();
  const { agent, palette } = props;
  const presentation = useHomeAgent(agent, props.project);
  return (
    <HomeAgentPressable
      agent={agent}
      presentation={presentation}
      selected={props.selected}
      pinningSupported={props.pinningSupported}
      onSelectThread={props.onSelectThread}
      onUnpinThread={props.onUnpinThread}
      className="h-[88px] flex-row items-center gap-3 rounded-3xl bg-grouped-card pl-4 pr-5"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <View className="h-16 w-16 items-center justify-center">
        <Svg width={64} height={64} style={{ position: "absolute" }} accessible={false}>
          <Path
            d={hexagon(31)}
            transform="translate(32 32)"
            fill={palette.screen}
            stroke={palette.ink}
            strokeOpacity={0.22}
            strokeWidth={1.4}
            strokeLinejoin="round"
          />
        </Svg>
        <AgentIcon heading={presentation.heading} project={props.project} size="tab" />
      </View>
      <View className="flex-1">
        <Text className="text-lg font-t3-medium text-foreground" numberOfLines={1}>
          {presentation.heading}
        </Text>
        <Text
          className="font-mono text-[10px] uppercase text-foreground-muted"
          style={{ letterSpacing: 1.4 }}
          numberOfLines={1}
        >
          {gt("Single agent", { $context: "an agent that works alone, with no worker agents" })}
          {presentation.statusText ? ` · ${presentation.statusText}` : ""}
        </Text>
      </View>
      {agent.state ? (
        <Svg width={46} height={46} accessible={false}>
          <DeckUnit state={agent.state} x={23} y={23} size={44} palette={palette} />
        </Svg>
      ) : null}
    </HomeAgentPressable>
  );
}
