import {
  claudeContextFullTokens,
  newSessionThresholdTokens,
} from "@t3tools/shared/agentContextPolicy";

import { coldAtMs, type ColdClearRule, isSessionRotationMessage } from "./ColdClear.ts";
import { type IdleCompactionRecords, idleThreadState } from "./IdleCompaction.ts";

/**
 * Fork: when an idle pinned agent starts its own new session, or null. `now` once the turn that
 * just ended left the context past the new-session threshold (`contextFull`); `at` when its session
 * turns cold under `coldRule`. Both wait for the same idle state as idle compaction, and one
 * rotation's note never starts another.
 */
export function sessionRotationDue(
  records: IdleCompactionRecords,
  nowMs: number,
  policy: { readonly contextFull: boolean; readonly coldRule: ColdClearRule | undefined },
):
  | {
      readonly runId: IdleCompactionRecords["runs"][number]["id"];
      readonly reason: "context_full";
    }
  | {
      readonly runId: IdleCompactionRecords["runs"][number]["id"];
      readonly reason: "cold";
      readonly atMs: number;
    }
  | null {
  const idle = idleThreadState(records, nowMs);
  if (idle === null || isSessionRotationMessage(idle.message.id)) return null;
  if (policy.contextFull && idle.providerThread.driver === "claudeAgent" && idle.usage) {
    const fullTokens = claudeContextFullTokens(idle.usage);
    if (fullTokens !== null && idle.usage.usedTokens >= newSessionThresholdTokens(fullTokens)) {
      return { runId: idle.latestRun.id, reason: "context_full" };
    }
  }
  if (policy.coldRule === undefined) return null;
  const atMs = coldAtMs(records, idle.providerThread, policy.coldRule);
  return atMs === undefined ? null : { runId: idle.latestRun.id, reason: "cold", atMs };
}
