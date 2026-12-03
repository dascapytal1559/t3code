import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View, type TextStyle } from "react-native";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { HomeAgentPressable, homeAgentKey, useHomeAgent, type HomeAgentsProps } from "./home-agent";
import {
  CHART_KEY_HEIGHT,
  CHART_ROW_PITCH,
  CHART_SIDE_INSET,
  chartBerthCount,
  chartFlagshipMetrics,
  layoutSeaChart,
  resolveChartGrid,
  worldSeat,
  type ChartPlace,
  type WorldGrid,
} from "./home-world-layout";
import {
  countThreadListV2CrewStates,
  type ThreadListV2Agent,
  type ThreadListV2CrewState,
} from "./threadListV2";

/**
 * The chart keeps its own paper and night colours whatever the app's theme, as a printed chart
 * would: one palette for light, one for dark.
 */
const CHART_PALETTES = {
  light: {
    paper: "#f2e8d2",
    paperHi: "#f9f2e2",
    land: "#e6d8b6",
    water: "#348b96",
    ink: "#1f2c4c",
    work: "#1c8a7b",
    you: "#c98a2e",
    youSoft: "#f0d39a",
    stripe: "#b8452a",
    sail: "#fcf7ea",
    hull: "#93603f",
    lamp: "#ffc94a",
    onFill: "#fcf7ea",
  },
  dark: {
    paper: "#0b1423",
    paperHi: "#12203a",
    land: "#1b2b47",
    water: "#50bec8",
    ink: "#e9dcba",
    work: "#45cdb0",
    you: "#e3b062",
    youSoft: "#4a3f29",
    stripe: "#d9704a",
    sail: "#f1e7cf",
    hull: "#7a5238",
    lamp: "#ffe28a",
    onFill: "#0b1423",
  },
} as const;

type ChartPalette = (typeof CHART_PALETTES)["light" | "dark"];

const SERIF = Platform.select({ ios: "ui-serif", default: "serif" });
const SHEET_MARGIN = 12;
const ISLAND =
  "M-62 20 C-54 0 -26 -6 -8 0 C10 -10 42 -6 56 10 C66 22 52 32 30 32 C6 38 -32 36 -50 31 C-60 29 -66 27 -62 20 Z";
const COAST = "M0 0 C-28 8 -42 36 -30 62 C-20 84 -40 104 -28 134 C-20 154 -8 164 0 170 Z";
/** Where on its block a lighthouse's island sits. */
const ISLAND_Y = 78;

function serif(size: number, palette: ChartPalette, style?: TextStyle): TextStyle {
  return { fontFamily: SERIF, fontSize: size, color: palette.ink, ...style };
}

/** A label on the chart. It may grow a little with the phone's text size, never out of place. */
function ChartLabel(props: {
  readonly style: TextStyle;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly align?: "left" | "center";
  /** A label its button already speaks, or one that is only drawing. */
  readonly silent?: boolean;
  readonly children: string;
}) {
  return (
    <Text
      accessible={!props.silent}
      accessibilityElementsHidden={props.silent}
      importantForAccessibility={props.silent ? "no" : "auto"}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
      maxFontSizeMultiplier={1.2}
      className="absolute"
      style={[
        { left: props.left, top: props.top, width: props.width },
        { textAlign: props.align ?? "center" },
        props.style,
      ]}
    >
      {props.children}
    </Text>
  );
}

/**
 * One berth: a worker under sail is working, one at anchor is waiting, and one flying a signal
 * flag in a soft gold box has something for the user. The marks carry the state without colour.
 */
function Berth(props: {
  readonly state: ThreadListV2CrewState | "empty";
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly palette: ChartPalette;
}) {
  const { state, x, y, size, palette } = props;
  const box = { x: x - size / 2, y: y - size / 2, width: size, height: size, rx: 3 };
  if (state === "empty") {
    return (
      <Rect
        {...box}
        fill="none"
        stroke={palette.ink}
        strokeOpacity={0.35}
        strokeDasharray={[2, 4]}
      />
    );
  }
  if (state === "working") {
    return (
      <G>
        <Rect {...box} fill={palette.work} stroke={palette.ink} strokeWidth={1.2} />
        <Path
          d={`M${x - 1} ${y - 10} V${y + 6} H${x - 9} Z M${x + 2} ${y - 7} V${y + 6} H${x + 9} Z`}
          fill={palette.onFill}
        />
        <Path
          d={`M${x - 10} ${y + 10} H${x + 10}`}
          stroke={palette.onFill}
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      </G>
    );
  }
  if (state === "waiting") {
    return (
      <G>
        <Rect
          {...box}
          fill={palette.paperHi}
          stroke={palette.ink}
          strokeWidth={1.2}
          strokeDasharray={[3, 2.5]}
        />
        <G
          transform={`translate(${x} ${y})`}
          fill="none"
          stroke={palette.ink}
          strokeWidth={1.5}
          strokeLinecap="round"
          opacity={0.8}
        >
          <Circle cy={-8} r={2.2} />
          <Path d="M0 -5.8 V9 M-4.5 -2.5 H4.5 M-8 3 Q-7 9 0 9 Q7 9 8 3" />
        </G>
      </G>
    );
  }
  return (
    <G>
      <Rect {...box} fill={palette.youSoft} stroke={palette.ink} strokeWidth={1.2} />
      <Path
        d={`M${x - 5} ${y + 10} V${y - 10}`}
        stroke={palette.ink}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      <Path
        d={`M${x - 5} ${y - 10} l13 4.5 l-13 4.5 z`}
        fill={palette.you}
        stroke={palette.ink}
        strokeWidth={1}
        strokeLinejoin="round"
      />
    </G>
  );
}

function stateColor(state: ThreadListV2CrewState | null, palette: ChartPalette) {
  return state === "forYou" ? palette.you : state === "working" ? palette.work : palette.ink;
}

function Wave(props: { readonly x: number; readonly y: number; readonly palette: ChartPalette }) {
  return (
    <Path
      d={`M${props.x} ${props.y} q4 -5 8 0 q4 5 8 0 q4 -5 8 0`}
      fill="none"
      stroke={props.palette.ink}
      strokeOpacity={0.3}
      strokeLinecap="round"
    />
  );
}

/** The flagship: a three-masted ship whose pennant takes the colour of the agent's own state. */
function Flagship(props: {
  readonly x: number;
  readonly y: number;
  readonly state: ThreadListV2CrewState | null;
  readonly palette: ChartPalette;
}) {
  const { palette } = props;
  return (
    <G
      transform={`translate(${props.x} ${props.y})`}
      stroke={palette.ink}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <Path
        d="M-64 32 q5 -5 10 0 t10 0 t10 0 M34 34 q5 -5 10 0 t10 0 t10 0"
        fill="none"
        strokeOpacity={0.45}
      />
      <Path
        d="M-44 12 L-64 1 M-64 1 L-20 -46 M4 -60 L48 8"
        fill="none"
        strokeOpacity={0.5}
        strokeWidth={1}
      />
      <Path d="M-20 14 V-46 M4 14 V-60 M27 12 V-40" strokeWidth={1.7} />
      <Path
        d="M-35 -8 Q-21 -15 -7 -8 L-9 -39 Q-21 -44 -33 -38 Z"
        fill={palette.sail}
        strokeWidth={1.3}
      />
      <Path
        d="M-11 -4 Q4 -13 20 -4 L18 -52 Q4 -58 -9 -52 Z"
        fill={palette.sail}
        strokeWidth={1.3}
      />
      <Path
        d="M16 -6 Q28 -12 39 -6 L37 -33 Q28 -37 18 -33 Z"
        fill={palette.sail}
        strokeWidth={1.3}
      />
      <Path
        d="M-46 12 C-41 29 -31 35 -18 35 H26 C39 35 47 25 51 8 L30 13 H-30 Z"
        fill={palette.hull}
        strokeWidth={1.5}
      />
      <Path d="M-36 21 H40 M-28 28 H34" fill="none" strokeOpacity={0.45} strokeWidth={1} />
      <Path
        d="M4 -60 l20 -5 l-20 -6 z"
        fill={props.state === null ? palette.sail : stateColor(props.state, palette)}
        strokeWidth={1}
      />
    </G>
  );
}

/** A lighthouse on its own island. Its lamp is lit, with beams, while the agent works. */
function Lighthouse(props: {
  readonly x: number;
  readonly y: number;
  readonly lit: boolean;
  readonly palette: ChartPalette;
}) {
  const { palette } = props;
  const beam = "M6 -47 L100 -74 L100 -20 Z";
  return (
    <G transform={`translate(${props.x} ${props.y})`}>
      <Path d={ISLAND} fill="none" stroke={palette.water} strokeOpacity={0.2} strokeWidth={20} />
      {props.lit ? (
        <>
          <Path d={beam} fill="url(#chart-beam)" />
          <Path d={beam} fill="url(#chart-beam)" transform="scale(-1 1)" />
        </>
      ) : null}
      <Path d={ISLAND} fill={palette.land} stroke={palette.ink} strokeWidth={1.3} />
      <Path
        d={ISLAND}
        fill="none"
        stroke={palette.ink}
        strokeOpacity={0.4}
        strokeWidth={6}
        strokeDasharray={[1, 3.2]}
      />
      <G stroke={palette.ink} strokeLinejoin="round">
        <Path d="M-9 8 L-5.5 -40 H5.5 L9 8 Z" fill={palette.sail} strokeWidth={1.4} />
        <Path
          d="M-7.6 -12 H7.6 L8.3 -2 H-8.3 Z M-6.2 -31 H6.2 L6.9 -22 H-6.9 Z"
          fill={palette.stripe}
          strokeWidth={1}
        />
        <Path d="M-10 -40 H10" strokeWidth={2.2} strokeLinecap="round" />
        <Rect
          x={-5.5}
          y={-51}
          width={11}
          height={11}
          fill={props.lit ? palette.lamp : palette.paperHi}
          strokeWidth={1.3}
        />
        <Path d="M-8 -51 L0 -60 L8 -51 Z" fill={palette.ink} strokeWidth={1} />
        <Path d="M22 8 v-9 h9 v9 M20 -1 l6.5 -6 l6.5 6" fill={palette.sail} strokeWidth={1.1} />
      </G>
    </G>
  );
}

function CompassRose(props: {
  readonly x: number;
  readonly y: number;
  readonly palette: ChartPalette;
}) {
  const { palette } = props;
  return (
    <G transform={`translate(${props.x} ${props.y})`}>
      <Circle
        r={40}
        fill={palette.paper}
        fillOpacity={0.6}
        stroke={palette.ink}
        strokeOpacity={0.55}
      />
      <Circle
        r={34}
        fill="none"
        stroke={palette.ink}
        strokeOpacity={0.4}
        strokeWidth={3}
        strokeDasharray={[1, 4.34]}
      />
      {[0, 1, 2, 3].map((quarter) => (
        <G key={`minor-${quarter}`} transform={`rotate(${45 + 90 * quarter}) scale(0.62)`}>
          <Path d="M0 -46 L7 -7 L0 0 Z" fill={palette.ink} fillOpacity={0.55} />
          <Path
            d="M0 -46 L-7 -7 L0 0 Z"
            fill={palette.paper}
            stroke={palette.ink}
            strokeOpacity={0.55}
          />
        </G>
      ))}
      {[0, 1, 2, 3].map((quarter) => (
        <G key={`major-${quarter}`} transform={`rotate(${90 * quarter})`}>
          <Path d="M0 -46 L7 -7 L0 0 Z" fill={palette.ink} />
          <Path
            d="M0 -46 L-7 -7 L0 0 Z"
            fill={palette.paper}
            stroke={palette.ink}
            strokeWidth={0.9}
          />
        </G>
      ))}
      <Circle r={3} fill={palette.paper} stroke={palette.ink} />
    </G>
  );
}

interface PlacedAgent {
  readonly agent: ThreadListV2Agent;
  readonly place: ChartPlace;
}

/** Where a route leaves a place and where it arrives at one, so the dots never cross a label. */
function routeEnds(placed: PlacedAgent, width: number, grid: WorldGrid, toward: "left" | "right") {
  const { place } = placed;
  if (place.kind === "flagship") {
    const metrics = chartFlagshipMetrics(grid, placed.agent.crewStates.length);
    const side = toward === "right" ? 1 : -1;
    return {
      leave: { x: width / 2 + side * 78, y: place.top + metrics.bannerTop + 11 },
      arrive: { x: width / 2 - 82, y: place.top + metrics.shipY + 2 },
    };
  }
  const x = place.side === "right" ? width - CHART_SIDE_INSET : CHART_SIDE_INSET;
  const inward = place.side === "right" ? -1 : 1;
  return {
    leave: { x: x + inward * 68, y: place.top + ISLAND_Y + 16 },
    arrive: { x: x + inward * -4, y: place.top + ISLAND_Y - 66 },
  };
}

/** The dotted route from one place to the next: round a fleet by the edge, else straight across. */
function routePath(from: PlacedAgent, to: PlacedAgent, width: number, grid: WorldGrid) {
  const toward = to.place.kind === "lighthouse" ? to.place.side : "left";
  const start = routeEnds(from, width, grid, toward).leave;
  const end = routeEnds(to, width, grid, toward).arrive;
  const side = toward === "right" ? 1 : -1;
  if (from.place.kind === "flagship" && end.y - start.y >= 180) {
    const edge = toward === "right" ? width - 20 : 20;
    // Down the edge until the fleet's counts are behind it, so the dots never cross them.
    const key = chartFlagshipMetrics(grid, from.agent.crewStates.length).keyTop + CHART_KEY_HEIGHT;
    const turn = Math.max(start.y + 69, from.place.top + key);
    return `M${start.x} ${start.y} C${start.x + side * 60} ${start.y - 2} ${edge} ${start.y + 19} ${edge} ${start.y + 69} V${turn} C${edge} ${turn + 36} ${end.x + side * 30} ${end.y - 40} ${end.x} ${end.y}`;
  }
  const drop = (end.y - start.y) / 2;
  return `M${start.x} ${start.y} C${start.x} ${start.y + drop} ${end.x} ${end.y - drop} ${end.x} ${end.y}`;
}

/**
 * Fork: the home as a sea chart. A coordinator is a flagship with its workers in berths behind
 * it; any other agent is a lighthouse on its own island, down a dotted route. Workers have no
 * names here.
 */
export function HomeWorldChart(props: HomeAgentsProps & { readonly onPressWorkers: () => void }) {
  const gt = useGT();
  const palette = CHART_PALETTES[useAppearancePreferences().themeAppearance];
  const [width, setWidth] = useState(0);
  const grid = resolveChartGrid(width);
  const layout = layoutSeaChart({
    sheetWidth: width,
    agents: props.agents.map((agent) => ({
      coordinator: agent.coordinator,
      crewCount: agent.crewStates.length,
    })),
  });
  const placed = props.agents.flatMap((agent, index): PlacedAgent[] => {
    const place = layout.places[index];
    return place ? [{ agent, place }] : [];
  });
  const fleet = props.agents.reduce(
    (total, agent) => total + (agent.coordinator ? agent.crewStates.length : 0),
    0,
  );
  const centre = width / 2;
  const firstFlagship = placed.find((entry) => entry.place.kind === "flagship");
  return (
    <View
      className="pb-2 pt-2"
      style={{ paddingHorizontal: SHEET_MARGIN }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width - SHEET_MARGIN * 2)}
    >
      {width > 0 ? (
        <View
          className="overflow-hidden rounded-[28px]"
          style={{ width, height: layout.height, backgroundColor: palette.paper }}
        >
          <Svg
            width={width}
            height={layout.height}
            style={{ position: "absolute" }}
            accessible={false}
          >
            <Defs>
              <RadialGradient id="chart-wash" cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor={palette.water} stopOpacity={0.13} />
                <Stop offset="1" stopColor={palette.water} stopOpacity={0} />
              </RadialGradient>
              <RadialGradient id="chart-vignette" cx="50%" cy="42%" r="75%">
                <Stop offset="0.55" stopColor={palette.ink} stopOpacity={0} />
                <Stop offset="1" stopColor={palette.ink} stopOpacity={0.14} />
              </RadialGradient>
              <LinearGradient id="chart-beam" x1="0" x2="1" y1="0" y2="0">
                <Stop offset="0" stopColor={palette.lamp} stopOpacity={0.5} />
                <Stop offset="1" stopColor={palette.lamp} stopOpacity={0} />
              </LinearGradient>
              <ClipPath id="chart-sea">
                <Rect x={11} y={11} width={width - 22} height={layout.height - 22} rx={18} />
              </ClipPath>
            </Defs>
            <Ellipse
              cx={centre - 40}
              cy={layout.height * 0.36}
              rx={width * 0.7}
              ry={220}
              fill="url(#chart-wash)"
            />
            <Ellipse
              cx={centre + 90}
              cy={layout.height * 0.82}
              rx={width * 0.6}
              ry={180}
              fill="url(#chart-wash)"
            />
            {layout.rose ? (
              <G stroke={palette.ink} strokeOpacity={0.09}>
                {Array.from({ length: 16 }, (_, ray) => {
                  const angle = (ray * Math.PI) / 8;
                  return (
                    <Line
                      key={ray}
                      x1={layout.rose?.x}
                      y1={layout.rose?.y}
                      x2={(layout.rose?.x ?? 0) + 2400 * Math.cos(angle)}
                      y2={(layout.rose?.y ?? 0) + 2400 * Math.sin(angle)}
                    />
                  );
                })}
              </G>
            ) : null}
            <Rect width={width} height={layout.height} fill="url(#chart-vignette)" />

            <Path
              d={`M${centre - 111} 30 H${centre - 53} M${centre + 53} 30 H${centre + 111}`}
              stroke={palette.ink}
              strokeOpacity={0.5}
            />

            {firstFlagship ? (
              <G clipPath="url(#chart-sea)">
                <G transform={`translate(${width - 11} ${firstFlagship.place.top - 14})`}>
                  <Path
                    d={COAST}
                    fill="none"
                    stroke={palette.water}
                    strokeOpacity={0.2}
                    strokeWidth={22}
                  />
                  <Path d={COAST} fill={palette.land} stroke={palette.ink} strokeWidth={1.3} />
                  <Path
                    d={COAST}
                    fill="none"
                    stroke={palette.ink}
                    strokeOpacity={0.4}
                    strokeWidth={7}
                    strokeDasharray={[1, 3.2]}
                  />
                </G>
              </G>
            ) : null}

            {placed.slice(1).map((entry, index) => {
              const previous = placed[index];
              return previous ? (
                <Path
                  key={homeAgentKey(entry.agent)}
                  d={routePath(previous, entry, width, grid)}
                  fill="none"
                  stroke={palette.ink}
                  strokeOpacity={0.6}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeDasharray={[0.1, 7.5]}
                />
              ) : null;
            })}

            {placed.map(({ agent, place }) => {
              if (place.kind === "lighthouse") {
                const x = place.side === "right" ? width - CHART_SIDE_INSET : CHART_SIDE_INSET;
                const open = place.side === "right" ? 36 : width - 70;
                return (
                  <G key={homeAgentKey(agent)}>
                    <Wave x={open} y={place.top + 156} palette={palette} />
                    <Lighthouse
                      x={x}
                      y={place.top + ISLAND_Y}
                      lit={agent.state === "working"}
                      palette={palette}
                    />
                  </G>
                );
              }
              const crew = agent.crewStates;
              const metrics = chartFlagshipMetrics(grid, crew.length);
              const berths = chartBerthCount(grid, crew.length);
              const top = place.top;
              const rowY = (index: number) =>
                top + metrics.firstRowY + Math.floor(index / grid.columns) * CHART_ROW_PITCH;
              const lastInRow = Math.min(berths, grid.columns) - 1;
              const banner = top + metrics.bannerTop;
              return (
                <G key={homeAgentKey(agent)}>
                  <Wave x={24} y={top + metrics.shipY - 30} palette={palette} />
                  <Wave x={30} y={top + metrics.keyTop + 34} palette={palette} />
                  <Flagship
                    x={centre}
                    y={top + metrics.shipY}
                    state={agent.state}
                    palette={palette}
                  />
                  <Path
                    d={`M${centre - 74} ${banner} H${centre + 74} L${centre + 66} ${banner + 11} L${centre + 74} ${banner + 22} H${centre - 74} L${centre - 66} ${banner + 11} Z`}
                    fill={palette.paperHi}
                    stroke={palette.ink}
                    strokeWidth={1.2}
                    strokeLinejoin="round"
                  />
                  {berths > 0 ? (
                    <G fill="none" stroke={palette.ink} strokeOpacity={0.65} strokeWidth={1.2}>
                      <Path
                        d={`M${centre} ${top + metrics.bannerBottom} V${top + metrics.barY} M${centre + Math.min(0, worldSeat(grid, 0).x)} ${top + metrics.barY} H${centre + Math.max(0, worldSeat(grid, lastInRow).x)}`}
                      />
                      {Array.from({ length: berths }, (_, index) => {
                        const from =
                          index < grid.columns
                            ? top + metrics.barY
                            : rowY(index) - CHART_ROW_PITCH + grid.size / 2;
                        return (
                          <Path
                            key={index}
                            d={`M${centre + worldSeat(grid, index).x} ${from} V${rowY(index) - grid.size / 2}`}
                          />
                        );
                      })}
                    </G>
                  ) : null}
                  {Array.from({ length: berths }, (_, index) => (
                    <Berth
                      key={index}
                      state={crew[index] ?? "empty"}
                      x={centre + worldSeat(grid, index).x}
                      y={rowY(index)}
                      size={grid.size}
                      palette={palette}
                    />
                  ))}
                </G>
              );
            })}

            {layout.rose ? (
              <CompassRose x={layout.rose.x} y={layout.rose.y} palette={palette} />
            ) : null}

            <Rect
              x={6.5}
              y={6.5}
              width={width - 13}
              height={layout.height - 13}
              rx={22}
              fill="none"
              stroke={palette.ink}
              strokeOpacity={0.55}
              strokeWidth={1.4}
            />
            <Rect
              x={11}
              y={11}
              width={width - 22}
              height={layout.height - 22}
              rx={18}
              fill="none"
              stroke={palette.ink}
              strokeOpacity={0.3}
              strokeWidth={0.8}
            />
          </Svg>

          <ChartLabel
            left={centre - 50}
            top={22}
            width={100}
            style={serif(11, palette, { letterSpacing: 3.2, opacity: 0.75 })}
          >
            {gt("CHART OF", { $context: "small heading over the name of a sea chart" })}
          </ChartLabel>
          <ChartLabel left={24} top={38} width={width - 48} style={serif(32, palette)}>
            {gt("Home Waters", { $context: "name of the sea chart that is the home screen" })}
          </ChartLabel>
          {fleet > 0 ? (
            <ChartLabel
              left={24}
              top={80}
              width={width - 48}
              style={serif(13.5, palette, { fontStyle: "italic", opacity: 0.72 })}
            >
              {gt("a fleet of {count}", { count: fleet, $context: "ships on a sea chart" })}
            </ChartLabel>
          ) : null}
          {layout.rose ? (
            <ChartLabel
              left={layout.rose.x - 12}
              top={layout.rose.y - 63}
              width={24}
              silent
              style={serif(12, palette, { fontWeight: "700" })}
            >
              {gt("N", { $context: "north on a compass rose" })}
            </ChartLabel>
          ) : null}

          {placed.map(({ agent, place }) => {
            const shared = {
              agent,
              palette,
              width,
              project: props.projectOf(agent.thread),
              selected: homeAgentKey(agent) === props.selectedThreadKey,
              pinningSupported: props.pinningSupported(agent.thread),
              onSelectThread: props.onSelectThread,
              onUnpinThread: props.onUnpinThread,
            };
            return place.kind === "flagship" ? (
              <FlagshipOverlay
                key={homeAgentKey(agent)}
                {...shared}
                top={place.top}
                grid={grid}
                onPressWorkers={props.onPressWorkers}
              />
            ) : (
              <LighthouseOverlay
                key={homeAgentKey(agent)}
                {...shared}
                top={place.top}
                side={place.side}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

interface ChartAgentProps {
  readonly agent: ThreadListV2Agent;
  readonly palette: ChartPalette;
  readonly width: number;
  readonly top: number;
  readonly project: EnvironmentProject | null;
  readonly selected: boolean;
  readonly pinningSupported: boolean;
  readonly onSelectThread: HomeAgentsProps["onSelectThread"];
  readonly onUnpinThread: HomeAgentsProps["onUnpinThread"];
}

/** What a place's press draws: a soft wash over the drawing under the finger. */
function pressWash(pressed: boolean, palette: ChartPalette) {
  return {
    borderRadius: 16,
    backgroundColor: pressed ? palette.ink : "transparent",
    opacity: pressed ? 0.08 : 1,
  };
}

function FlagshipOverlay(
  props: ChartAgentProps & { readonly grid: WorldGrid; readonly onPressWorkers: () => void },
) {
  const gt = useGT();
  const { agent, palette, width, top, grid } = props;
  const presentation = useHomeAgent(agent, props.project);
  const crew = agent.crewStates;
  const counts = countThreadListV2CrewStates(crew);
  const metrics = chartFlagshipMetrics(grid, crew.length);
  const centre = width / 2;
  const keyStyle = serif(13, palette);
  const key: ReadonlyArray<readonly [ThreadListV2CrewState, string]> = [
    ["working", gt("working", { $context: "caption after a count of workers" })],
    ["waiting", gt("waiting", { $context: "caption after a count of workers" })],
    ["forYou", gt("for you", { $context: "caption after a count of workers holding something" })],
  ];
  return (
    <>
      <ChartLabel
        left={centre - 60}
        top={top + metrics.bannerTop + 3}
        width={120}
        silent
        style={serif(12.5, palette, { fontWeight: "700", letterSpacing: 3.4 })}
      >
        {presentation.heading.toLocaleUpperCase()}
      </ChartLabel>
      {presentation.statusText ? (
        <ChartLabel
          left={centre + 60}
          top={top + metrics.shipY - 56}
          width={Math.max(40, centre - 60 - 44)}
          align="left"
          silent
          style={serif(13, palette, {
            fontStyle: "italic",
            fontWeight: "600",
            color: stateColor(agent.state, palette),
          })}
        >
          {presentation.statusText}
        </ChartLabel>
      ) : null}
      <View
        className="absolute"
        style={{ left: centre - 84, top: top + 8, width: 168, height: metrics.bannerBottom }}
      >
        <HomeAgentPressable
          agent={agent}
          presentation={presentation}
          selected={props.selected}
          pinningSupported={props.pinningSupported}
          onSelectThread={props.onSelectThread}
          onUnpinThread={props.onUnpinThread}
          style={({ pressed }) => ({
            width: 168,
            height: metrics.bannerBottom,
            ...pressWash(pressed, palette),
          })}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Workers: {working} working, {waiting} waiting, {forYou} for you", {
          working: counts.working,
          waiting: counts.waiting,
          forYou: counts.forYou,
        })}
        onPress={props.onPressWorkers}
        className="absolute"
        style={({ pressed }) => ({
          left: 24,
          top: top + metrics.barY - 4,
          width: width - 48,
          height: metrics.keyTop + CHART_KEY_HEIGHT - metrics.barY,
          ...pressWash(pressed, palette),
        })}
      />
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute flex-row items-center justify-center gap-4"
        style={{ left: 0, width, top: top + metrics.keyTop - 2, height: 18 }}
      >
        {key.map(([state, caption]) => (
          <View key={state} className="flex-row items-center gap-1.5">
            <Svg width={16} height={16} accessible={false}>
              <KeySwatch state={state} palette={palette} />
            </Svg>
            <Text maxFontSizeMultiplier={1.2} style={keyStyle}>
              <Text style={[keyStyle, { fontWeight: "700" }]}>{counts[state]}</Text> {caption}
            </Text>
          </View>
        ))}
      </View>
    </>
  );
}

function KeySwatch(props: {
  readonly state: ThreadListV2CrewState;
  readonly palette: ChartPalette;
}) {
  const { state, palette } = props;
  const box = { x: 1, y: 1, width: 14, height: 14, rx: 2 };
  if (state === "working") return <Rect {...box} fill={palette.work} stroke={palette.ink} />;
  if (state === "waiting") {
    return <Rect {...box} fill={palette.paperHi} stroke={palette.ink} strokeDasharray={[2.5, 2]} />;
  }
  return (
    <G>
      <Rect {...box} fill={palette.youSoft} stroke={palette.ink} />
      <Path
        d="M5.5 12.5 V3.5 l6 2.2 l-6 2.2"
        fill={palette.you}
        stroke={palette.ink}
        strokeWidth={0.8}
        strokeLinejoin="round"
      />
    </G>
  );
}

function LighthouseOverlay(props: ChartAgentProps & { readonly side: "left" | "right" }) {
  const { agent, palette, width, top } = props;
  const presentation = useHomeAgent(agent, props.project);
  const x = props.side === "right" ? width - CHART_SIDE_INSET : CHART_SIDE_INSET;
  return (
    <>
      <ChartLabel
        left={x - 84}
        top={top + ISLAND_Y + 46}
        width={168}
        silent
        style={serif(12.5, palette, { fontWeight: "700", letterSpacing: 3.4 })}
      >
        {presentation.heading.toLocaleUpperCase()}
      </ChartLabel>
      {presentation.statusText ? (
        <ChartLabel
          left={x - 84}
          top={top + ISLAND_Y + 64}
          width={168}
          silent
          style={serif(12.5, palette, {
            fontStyle: "italic",
            fontWeight: "700",
            color: stateColor(agent.state, palette),
          })}
        >
          {presentation.statusText}
        </ChartLabel>
      ) : null}
      <View
        className="absolute"
        style={{ left: x - 84, top: top + 10, width: 168, height: ISLAND_Y + 78 }}
      >
        <HomeAgentPressable
          agent={agent}
          presentation={presentation}
          selected={props.selected}
          pinningSupported={props.pinningSupported}
          onSelectThread={props.onSelectThread}
          onUnpinThread={props.onUnpinThread}
          style={({ pressed }) => ({
            width: 168,
            height: ISLAND_Y + 78,
            ...pressWash(pressed, palette),
          })}
        />
      </View>
    </>
  );
}
