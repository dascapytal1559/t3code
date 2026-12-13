import {
  emblemTurns,
  routedModelMark,
  type RoutedModel,
} from "@t3tools/client-runtime/model-routing";
import { T } from "gt-react-native";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function ModelEmblem(props: { readonly name: string; readonly size: number }) {
  const mark = routedModelMark(props.name);
  const color = mark[useAppearancePreferences().themeAppearance];
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 40 40">
      {mark.emblem.map((shape) =>
        emblemTurns(shape).map((turn) => (
          <Path
            key={`${shape.path}:${turn}`}
            d={shape.path}
            fill={shape.stroke === undefined ? color : "none"}
            stroke={shape.stroke === undefined ? undefined : color}
            strokeWidth={shape.stroke}
            transform={`rotate(${turn} 20 20)`}
          />
        )),
      )}
    </Svg>
  );
}

/** A model as the details show it: emblem, name, version and app. */
export function RoutedModelLabel(props: { readonly model: RoutedModel }) {
  const { app, name, version } = props.model;
  return (
    <View className="flex-row items-center gap-3">
      <ModelEmblem name={name} size={34} />
      <View className="shrink">
        <Text className="font-t3-semibold text-lg text-foreground">
          {name}
          {version === null ? null : (
            <Text className="text-sm text-foreground-muted"> {version}</Text>
          )}
        </Text>
        <Text className="text-sm text-foreground-muted">{app}</Text>
      </View>
    </View>
  );
}

export function NeedsYes(props: { readonly className?: string; readonly textClassName: string }) {
  return (
    <View className={cn("flex-row items-center gap-1", props.className)}>
      <SymbolView
        name={{ ios: "lock", android: "lock" }}
        size={12}
        tintColorClassName="accent-warning-foreground"
        type="monochrome"
      />
      <Text className={cn("shrink font-t3-medium text-warning-foreground", props.textClassName)}>
        <T>needs your yes</T>
      </Text>
    </View>
  );
}
