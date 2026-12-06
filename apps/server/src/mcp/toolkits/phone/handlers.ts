import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PhonePushService from "../../../phonePush/PhonePushService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { threadNotFound } from "../../threadAccess.ts";
import { PhoneToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(PhoneToolkit, {
  notify_phone: McpToolAccess.writes(({ title, body, threadId }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const target = threadId ?? scope.thread?.threadId;
      if (target === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "target_required",
          message: "Pass `threadId`: the thread a tap on the notification opens.",
        });
      }
      if (threadId !== undefined) {
        const shell = yield* threads
          .getThreadShell(threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (shell === null || shell.deletedAt !== null) {
          return yield* threadNotFound(
            threads,
            scope,
            threadId,
            `Thread \`${threadId}\` was not found.`,
          );
        }
      }
      const phonePush = yield* PhonePushService.PhonePushService;
      return yield* phonePush
        .notify({ threadId: target, title, body })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.detail }),
          ),
        );
    }),
  ),
});
