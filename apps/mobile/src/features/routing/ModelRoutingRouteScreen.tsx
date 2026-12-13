import { StackActions, useNavigation } from "@react-navigation/native";
import {
  findRoutingRules,
  routedModelCentres,
  routedModelMark,
  routingBoard,
  routingLines,
  type RoutingBoard,
} from "@t3tools/client-runtime/model-routing";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Path } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useServerConfigs } from "../../state/entities";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { ModelEmblem, NeedsYes } from "./RoutedModelLabel";

const MODEL_GAP = 48;
const OR_WIDTH = 16;

/** Fork: the read-only page of FirstMate's model routing table, as on web. */
export function ModelRoutingRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const serverConfigs = useServerConfigs();
  const rules = findRoutingRules(serverConfigs, null);
  return (
    <SettingsScreen title={gt`Model routing`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="px-screen-edge pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {rules.length === 0 ? (
          <Text className="px-4 py-12 text-center text-sm text-foreground-muted">
            {serverConfigs.size === 0 ? (
              <T>Connect an environment to see its model routing.</T>
            ) : (
              <T>No model routing yet. It shows here once FirstMate sends its table.</T>
            )}
          </Text>
        ) : (
          <RoutingMap board={routingBoard(rules)} />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

interface Box {
  readonly y: number;
  readonly height: number;
}

/** The routing table as a map: follow a line from the work to its model, or back from a model. */
function RoutingMap({ board }: { readonly board: RoutingBoard }) {
  const gt = useGT();
  const navigation = useNavigation();
  const [linkWidth, setLinkWidth] = useState(0);
  const [boxes, setBoxes] = useState<Readonly<Record<string, Box>>>({});
  const rowBoxes = board.rows.flatMap(({ rule }) => boxes[rule.work] ?? []);
  const measured = linkWidth > 0 && rowBoxes.length === board.rows.length;
  const rowCentres = rowBoxes.map(({ y, height }) => y + height / 2);
  const modelCentres = measured ? routedModelCentres(board, rowCentres, MODEL_GAP) : [];

  return (
    <View>
      <View className="flex-row items-end justify-between border-b border-border pb-3">
        <Text accessibilityRole="header" className="shrink font-serif text-2xl text-foreground">
          <T>Kind of work</T>
        </Text>
        <Text accessibilityRole="header" className="w-[24%] font-serif text-2xl text-foreground">
          <T context="column heading, an AI model">Model</T>
        </Text>
      </View>
      <View
        className="mt-1 flex-row"
        style={{ minHeight: (modelCentres.at(-1) ?? 0) + MODEL_GAP / 2 }}
      >
        <View className="flex-1">
          {board.rows.map(({ rule, models }, index) => (
            <View
              key={rule.work}
              onLayout={({ nativeEvent: { layout } }) =>
                setBoxes((current) => ({
                  ...current,
                  [rule.work]: { y: layout.y, height: layout.height },
                }))
              }
            >
              {index === 0 ? null : <View className="ms-5 h-px bg-border" />}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[
                  rule.work,
                  models.map((model) => board.models[model]!.name).join(" / "),
                  rule.note,
                  rule.needsYes && gt`needs your yes`,
                ]
                  .filter(Boolean)
                  .join(", ")}
                className="min-h-12 flex-row items-center gap-1.5 py-2 pe-1 active:opacity-60"
                onPress={() =>
                  navigation.dispatch(StackActions.push("ModelRoutingDetail", { work: rule.work }))
                }
              >
                <View className="w-3.5">
                  <SymbolView
                    name="plus"
                    size={12}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </View>
                <View className="shrink">
                  <Text className="font-t3-medium text-sm text-foreground">{rule.work}</Text>
                  {rule.note === undefined ? null : (
                    <Text className="text-2xs text-foreground-muted">{rule.note}</Text>
                  )}
                  {rule.needsYes ? <NeedsYes textClassName="text-2xs" /> : null}
                </View>
              </Pressable>
            </View>
          ))}
        </View>
        <View
          className="w-[14%]"
          onLayout={({ nativeEvent: { layout } }) => setLinkWidth(layout.width)}
        >
          {measured ? (
            <Lines
              board={board}
              width={linkWidth}
              rowCentres={rowCentres}
              modelCentres={modelCentres}
            />
          ) : null}
        </View>
        <View className="w-[24%]">
          {modelCentres.map((centre, index) => {
            const model = board.models[index]!;
            return (
              <Pressable
                key={model.id}
                accessibilityRole="button"
                accessibilityLabel={gt({
                  context: "button, opens the kinds of work a model does",
                })`${{ model: [model.name, model.version].filter(Boolean).join(" ") }}, ${{ app: model.app }}`}
                className="absolute inset-x-0 flex-row items-center gap-1.5 active:opacity-60"
                style={{ height: MODEL_GAP, top: centre - MODEL_GAP / 2 }}
                onPress={() =>
                  navigation.dispatch(StackActions.push("ModelRoutingDetail", { model: model.id }))
                }
              >
                <ModelEmblem name={model.name} size={23} />
                <Text
                  adjustsFontSizeToFit
                  numberOfLines={1}
                  className="shrink font-t3-semibold text-base text-foreground"
                >
                  {model.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

function Lines(props: {
  readonly board: RoutingBoard;
  readonly width: number;
  readonly rowCentres: ReadonlyArray<number>;
  readonly modelCentres: ReadonlyArray<number>;
}) {
  const { board } = props;
  const { themeAppearance } = useAppearancePreferences();
  const { routes, forks } = routingLines(board, { ...props, orWidth: OR_WIDTH });
  return (
    <>
      <Svg className="absolute inset-0" width="100%" height="100%">
        {routes.map(({ row, model, path, end }) => {
          const color = routedModelMark(board.models[model]!.name)[themeAppearance];
          return [
            <Path
              key={`${row}:${model}`}
              d={path}
              fill="none"
              stroke={color}
              strokeLinecap="round"
              strokeWidth={1.5}
              opacity={0.8}
            />,
            <Circle key={`${row}:${model}:end`} cx={end.x} cy={end.y} r={2.3} fill={color} />,
          ];
        })}
      </Svg>
      {forks.map(({ row, or }) => (
        <Text
          key={row}
          accessible={false}
          allowFontScaling={false}
          className="absolute text-center font-serif text-sm text-foreground-muted italic"
          style={{ left: or.x - OR_WIDTH, top: or.y - 10, width: OR_WIDTH * 2 }}
        >
          <T context="between two models, either of which may do the work">or</T>
        </Text>
      ))}
    </>
  );
}
