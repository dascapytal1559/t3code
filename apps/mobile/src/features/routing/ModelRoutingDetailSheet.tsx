import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  findRoutingRules,
  formatRoutingDay,
  routingBoard,
  routingThinking,
  type RoutingBoard,
  type RoutingRow,
} from "@t3tools/client-runtime/model-routing";
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { Fragment, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useServerConfigs } from "../../state/entities";
import { NeedsYes, RoutedModelLabel } from "./RoutedModelLabel";

export type ModelRoutingDetailParams =
  | { readonly work: string; readonly model?: undefined }
  | { readonly model: string; readonly work?: undefined };

/** One kind of work, or one model and every kind of work it does, opened from the routing map. */
export function ModelRoutingDetailSheet({ route }: StaticScreenProps<ModelRoutingDetailParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { work, model } = route.params;
  const board = routingBoard(findRoutingRules(useServerConfigs(), null));
  const row = board.rows.find(({ rule }) => rule.work === work);
  const modelIndex = board.models.findIndex(({ id }) => id === model);
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        title={
          work === undefined
            ? gt({ context: "column heading, an AI model" })`Model`
            : gt`Kind of work`
        }
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="px-5 pt-2"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {row !== undefined ? (
            <RuleDetails board={board} row={row} />
          ) : modelIndex >= 0 ? (
            <ModelDetails board={board} index={modelIndex} />
          ) : (
            <Text className="pt-6 text-center text-sm text-foreground-muted">
              <T>This is no longer in the routing table.</T>
            </Text>
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function RuleDetails({ board, row }: { readonly board: RoutingBoard; readonly row: RoutingRow }) {
  return (
    <View className="gap-4">
      <View className="gap-2">
        <Text accessibilityRole="header" className="font-serif text-3xl text-foreground">
          {row.rule.work}
        </Text>
        <RuleBody row={row} />
      </View>
      <View className="gap-2.5 border-y border-border py-4">
        <View className="flex-row flex-wrap items-center gap-x-5 gap-y-3">
          {row.models.map((model, index) => (
            <Fragment key={model}>
              {index === 0 ? null : (
                <Text className="font-serif text-lg text-foreground-muted italic">
                  <T context="between two models, either of which may do the work">or</T>
                </Text>
              )}
              <RoutedModelLabel model={board.models[model]!} />
            </Fragment>
          ))}
        </View>
        {row.rule.note === undefined ? null : (
          <Text className="text-sm text-foreground-muted">{row.rule.note}</Text>
        )}
      </View>
      <RuleReason row={row} />
    </View>
  );
}

function ModelDetails({ board, index }: { readonly board: RoutingBoard; readonly index: number }) {
  const gt = useGT();
  const model = board.models[index]!;
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View>
      <RoutedModelLabel model={model} />
      <Text className="mt-5 mb-2 text-sm text-foreground-muted">
        <T>Kind of work</T>
      </Text>
      {model.rows.map((at) => {
        const row = board.rows[at]!;
        const expanded = open === row.rule.work;
        return (
          <View key={row.rule.work} className="border-t border-border">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                row.rule.needsYes ? `${row.rule.work}, ${gt`needs your yes`}` : row.rule.work
              }
              accessibilityState={{ expanded }}
              className="min-h-13 flex-row items-center gap-2.5 py-2.5 active:opacity-60"
              onPress={() => setOpen(expanded ? null : row.rule.work)}
            >
              <SymbolView
                name={expanded ? "minus" : "plus"}
                size={14}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <View className="shrink">
                <Text
                  className={
                    expanded
                      ? "font-t3-semibold text-base text-foreground"
                      : "text-base text-foreground"
                  }
                >
                  {row.rule.work}
                </Text>
                {row.rule.needsYes && !expanded ? <NeedsYes textClassName="text-xs" /> : null}
              </View>
            </Pressable>
            {expanded ? (
              <View className="gap-3 ps-6 pb-4">
                <RuleBody row={row} />
                {row.models.length === 1 ? null : (
                  <Text className="text-sm text-foreground-muted">
                    {row.models.map((other) => board.models[other]!.name).join(" / ")}
                    {row.rule.note === undefined ? null : `, ${row.rule.note}`}
                  </Text>
                )}
                <RuleReason row={row} />
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function RuleBody({ row }: { readonly row: RoutingRow }) {
  const m = useMessages();
  const locale = useLocale();
  const { rule } = row;
  return (
    <>
      {rule.when === undefined ? null : (
        <Text className="text-base text-foreground">{rule.when}</Text>
      )}
      {rule.needsYes ? <NeedsYes textClassName="text-sm" /> : null}
      <View className="mt-1 flex-row flex-wrap gap-x-6 gap-y-1.5">
        <Text className="text-sm text-foreground-muted">
          <T context="label, how hard the model thinks">Thinks</T>{" "}
          <Text className="font-t3-medium text-sm text-foreground">{routingThinking(rule, m)}</Text>
        </Text>
        {rule.since === undefined ? null : (
          <Text className="text-sm text-foreground-muted">
            <T context="label, the day a rule was made">Since</T>{" "}
            <Text className="font-t3-medium text-sm text-foreground">
              {formatRoutingDay(rule.since, locale)}
            </Text>
          </Text>
        )}
      </View>
    </>
  );
}

function RuleReason({ row }: { readonly row: RoutingRow }) {
  const { why } = row.rule;
  if (why === undefined) return null;
  return why.quoted ? (
    <View className="gap-1.5">
      <Text className="text-sm text-foreground-muted">
        <T>Why, your words</T>
      </Text>
      <Text selectable className="font-serif text-xl text-foreground">
        “{why.text}”
      </Text>
    </View>
  ) : (
    <Text selectable className="text-base text-foreground">
      <Text className="text-sm text-foreground-muted">
        <T context="label, the reason for a rule">Why</T>
      </Text>
      : {why.text}
    </Text>
  );
}
