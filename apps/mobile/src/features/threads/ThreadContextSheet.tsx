import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  isPinnedAgentThread,
  type ThreadId,
} from "@t3tools/contracts";
import { isClaudeInstance } from "@t3tools/shared/agentContextPolicy";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { T, useGT, useLocale } from "gt-react-native";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FitSheet } from "../../components/ui/FitSheet";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppText as Text } from "../../components/ui/AppText";
import {
  deriveThreadContextWindow,
  deriveThreadLatestTokenUsage,
  formatContextWindowPercentage,
  resolveThreadContextActions,
} from "../../lib/threadContextWindow";
import { AgentContextPolicySection } from "./AgentContextPolicySection";
import { queueThreadCommand } from "../../state/queue-thread-command";
import { useEnvironmentScope } from "../../state/session";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";

type ThreadContextTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/**
 * Fork: the phone's context window dialog, as the desktop's context ring opens it. A pinned agent
 * leads with a fresh session, compaction steps back, and its context settings follow below the
 * fold; other threads only compact.
 */
export function ThreadContextSheet({ route }: StaticScreenProps<ThreadContextTarget>) {
  const navigation = useNavigation();
  const gt = useGT();
  const locale = useLocale();
  const { environmentId, threadId } = route.params;
  const threadRef = scopeThreadRef(environmentId, threadId);
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const detail = useAtomValue(environmentThreadDetails.threadAtom(threadRef));
  const visibleTurnItems = useAtomValue(
    environmentThreadDetails.visibleTurnItemsAtom({ environmentId, threadId }),
  );
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const rotateSession = useAtomCommand(threadEnvironment.rotateSession, { reportFailure: false });
  const usage = deriveThreadContextWindow(detail?.projection, visibleTurnItems);
  const serverSettings = runtime?.serverConfig?.settings;
  const showsAgentPolicy =
    thread !== null &&
    serverSettings !== undefined &&
    isPinnedAgentThread(thread) &&
    isClaudeInstance(serverSettings, thread.providerInstanceId);

  const actions = resolveThreadContextActions({
    thread,
    providers: runtime?.serverConfig?.providers ?? [],
    canOperateThread,
    connected: runtime?.connectionState === "connected",
    usedTokens: usage?.usedTokens ?? 0,
  });
  const cannotChange = gt("This connection cannot change threads.");
  const startsNewSession = actions.startNewSession !== null;
  const startNewSessionDisabledReason =
    actions.startNewSession?.blocked === "permission"
      ? cannotChange
      : actions.startNewSession?.blocked === "busy"
        ? gt("This agent is busy. Start a new session once its turn ends.")
        : actions.startNewSession?.blocked
          ? gt("Starting a new session is unavailable right now")
          : null;
  const providerCompacts = actions.compact !== null;
  const compactDisabledReason =
    actions.compact?.blocked === "permission"
      ? cannotChange
      : actions.compact?.blocked
        ? gt("Compacting is unavailable right now")
        : null;

  const startNewSession = async () => {
    if (startNewSessionDisabledReason !== null) return;
    const result = await rotateSession({ environmentId, input: { threadId } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt("Failed to start a new session."), String(squashAtomCommandFailure(result)));
      return;
    }
    navigation.goBack();
  };
  const compact = async () => {
    if (thread === null || compactDisabledReason !== null) return;
    const queued = await queueThreadCommand({ thread, runtime, text: "/compact" });
    if (queued !== null) navigation.goBack();
  };

  const usedPercentage = formatContextWindowPercentage(usage?.usedPercentage ?? null);
  const normalizedPercentage = Math.max(0, Math.min(100, usage?.usedPercentage ?? 0));
  const totalProcessed = usage?.totalProcessedTokens ?? null;
  return (
    <FitSheet
      header={<SheetHeader title={gt("Context window")} onClose={() => navigation.goBack()} />}
      showsVerticalScrollIndicator={false}
    >
      {usage === null ? (
        <Text className="text-sm text-foreground-muted">
          <T>This thread has not reported its context window yet.</T>
        </Text>
      ) : (
        <View className="gap-3">
          <View className="flex-row items-baseline justify-between gap-3">
            <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
              {usedPercentage ?? formatTokens(usage.usedTokens)}
            </Text>
            <Text className="text-sm tabular-nums text-foreground-muted">
              {usage.maxTokens == null
                ? gt("{used} tokens", { used: formatTokens(usage.usedTokens) })
                : gt("{used} of {max} tokens", {
                    used: formatTokens(usage.usedTokens),
                    max: formatTokens(usage.maxTokens),
                  })}
            </Text>
          </View>
          {usage.maxTokens == null ? null : (
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={gt("Context window usage")}
              accessibilityValue={{ min: 0, max: 100, now: Math.round(normalizedPercentage) }}
              className="h-1.5 w-full overflow-hidden rounded-full bg-subtle"
            >
              <View
                className={
                  normalizedPercentage > 90
                    ? "h-full rounded-full bg-danger-foreground"
                    : "h-full rounded-full bg-foreground-muted"
                }
                style={{ width: `${normalizedPercentage}%` }}
              />
            </View>
          )}
          {totalProcessed !== null && totalProcessed > 0 ? (
            <DetailRow label={gt("Total processed")} value={formatTokens(totalProcessed)} />
          ) : null}
          {usage.cost == null ? null : (
            <DetailRow
              label={gt("Cost")}
              value={`${usage.cost.currency} ${usage.cost.amount.toFixed(
                Math.abs(usage.cost.amount) > 0 && Math.abs(usage.cost.amount) < 0.01 ? 4 : 2,
              )}`}
            />
          )}
          {showsAgentPolicy ? null : usage.compactsAutomatically ? (
            <Text className="text-xs text-foreground-muted">
              {typeof usage.autoCompactThreshold === "number" && usage.autoCompactThreshold > 0
                ? gt("Compacts automatically at about {tokens} tokens.", {
                    tokens: usage.autoCompactThreshold.toLocaleString(locale),
                  })
                : gt("Context compacts automatically when needed.")}
            </Text>
          ) : null}
        </View>
      )}
      <View className="gap-2 pt-2">
        {startsNewSession ? (
          <>
            <Button
              icon="eraser"
              label={gt("Start a new session")}
              tone="primary"
              fullWidth
              disabled={startNewSessionDisabledReason !== null}
              onPress={() => void startNewSession()}
            />
            {startNewSessionDisabledReason === null ? null : (
              <Text className="text-center text-xs text-foreground-muted">
                {startNewSessionDisabledReason}
              </Text>
            )}
          </>
        ) : null}
        {providerCompacts ? (
          <>
            <Button
              icon={startsNewSession ? undefined : "arrow.down.right.and.arrow.up.left"}
              label={gt("Compact context")}
              tone={startsNewSession ? "text" : "secondary"}
              fullWidth
              disabled={compactDisabledReason !== null}
              onPress={() => void compact()}
            />
            {compactDisabledReason === null ||
            (startsNewSession && compactDisabledReason === startNewSessionDisabledReason) ? null : (
              <Text className="text-center text-xs text-foreground-muted">
                {compactDisabledReason}
              </Text>
            )}
          </>
        ) : null}
      </View>
      {showsAgentPolicy && thread !== null ? (
        <AgentContextPolicySection
          environmentId={environmentId}
          thread={thread}
          usage={deriveThreadLatestTokenUsage(detail?.projection)}
          settings={serverSettings}
          cannotChangeReason={
            !canOperateThread
              ? cannotChange
              : runtime?.connectionState === "connected"
                ? null
                : gt("Changing this is unavailable right now")
          }
        />
      ) : null}
    </FitSheet>
  );
}

function DetailRow(props: { readonly label: string; readonly value: string }) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="text-sm text-foreground-muted">{props.label}</Text>
      <Text className="text-sm font-t3-medium tabular-nums text-foreground">{props.value}</Text>
    </View>
  );
}
