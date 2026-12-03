import type { SelectedUsage } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  formatCacheReadShare,
  formatCount,
  formatPercent,
  formatTokens,
  formatUsdShort,
} from "@t3tools/shared/usageFormat";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { collectExternalUsageLinks } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import { use } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { environmentPresentations } from "../../state/presentation";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { useFigureDim } from "./usageMotion";

/** The window's total over what it counts, as the desktop's headline reads. */
export function UsageHeadline({
  merged,
  metric,
  dimmed,
}: {
  readonly merged: SelectedUsage;
  readonly metric: "cost" | "tokens";
  /** Its figures are still arriving. */
  readonly dimmed: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const figureDim = useFigureDim(dimmed);
  const cacheReadShare = formatCacheReadShare(merged);
  const aside =
    metric === "cost"
      ? gt("API estimate")
      : cacheReadShare === null
        ? null
        : gt("{share} cache reads", { share: cacheReadShare });
  return (
    <View className="gap-[4px]">
      <View className="flex-row flex-wrap items-baseline gap-x-[8px]">
        {/* Hung 1 pt out: a figure this size starts that much further into its box than the small text under it. */}
        <Animated.Text
          style={figureDim}
          className="-ml-[1px] font-t3-bold text-[36px] leading-[40px] tabular-nums text-foreground"
        >
          {metric === "cost"
            ? formatUsdShort(merged.costUsd, locale)
            : formatTokens(merged.totalTokens)}
        </Animated.Text>
        {aside === null ? null : (
          <Text className="text-xs tabular-nums text-foreground-muted">{aside}</Text>
        )}
      </View>
      <Animated.Text
        style={figureDim}
        className="font-sans text-xs tabular-nums text-foreground-muted"
      >
        {metric === "cost"
          ? gt(
              "{count, plural, one {{sessions} session · {tokens} tokens} other {{sessions} sessions · {tokens} tokens}}",
              {
                count: merged.sessions,
                sessions: formatCount(merged.sessions, locale),
                tokens: formatTokens(merged.totalTokens),
              },
            )
          : gt("{count, plural, one {{formatted} session} other {{formatted} sessions}}", {
              count: merged.sessions,
              formatted: formatCount(merged.sessions, locale),
            })}
      </Animated.Text>
      {/* The desktop keeps this behind a hover; a phone has none, so it is a line of its own. */}
      {metric === "cost" && merged.costQuality.unpricedShare > 0 ? (
        <Text className="text-xs text-foreground-muted">
          <T>
            API estimate excludes <Var>{formatPercent(merged.costQuality.unpricedShare)}</Var>{" "}
            unpriced records.
          </T>
        </Text>
      ) : null}
    </View>
  );
}

/** Where ChatGPT's own shared usage is managed, for environments whose Codex runs on it. */
export function UsageChatGptLink({
  selectedEnvironmentIds,
}: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const m = useMessages();
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const usage = collectExternalUsageLinks(selected, m).find(
    (link) => link.url === CHATGPT_USAGE_URL,
  );
  if (!usage) return null;
  return (
    <View>
      <View className="flex-row items-center justify-between gap-[12px]">
        <Text numberOfLines={1} className="min-w-0 shrink text-xs text-foreground-muted">
          <T>ChatGPT shared usage</T>
        </Text>
        <Pressable
          accessibilityRole="link"
          onPress={() => void tryOpenExternalUrl(usage.url)}
          className="h-[44px] flex-row items-center gap-[4px] active:opacity-60"
        >
          <Text className="font-t3-medium text-xs text-foreground">
            <T>Manage usage</T>
          </Text>
          <SymbolView
            name="arrow.up.right"
            size={11}
            weight="semibold"
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
      </View>
      <Text className="text-xs text-foreground-muted">
        <T>
          <Var>{usage.accounts.join(", ")}</Var>. Open ChatGPT with the account you connected.
        </T>
      </Text>
    </View>
  );
}
