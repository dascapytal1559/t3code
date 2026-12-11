import {
  CommandId,
  OrchestratorMcpFailure,
  TurnItemId,
  type ConfirmRequestReply,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { askArchive } from "../../../confirm/ConfirmRequests.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ConfirmToolkit } from "./tools.ts";

// The agent's wait, not the request's: the archive keeps that for 24 hours, and so does the card.
const WAIT = "1 hour";
const STILL_WAITING =
  "The card stays in this thread and still works for 24 hours from the asking, so a later send is possible.";

const failure = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

const decodeAnswer = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.optionalKey(Schema.String),
      state: Schema.optionalKey(Schema.String),
      outcome: Schema.optionalKey(Schema.String),
      said: Schema.optionalKey(Schema.String),
    }),
  ),
);
const readAnswer = (reply: ConfirmRequestReply) =>
  Option.getOrElse(decodeAnswer(reply.body), () => ({}) as { readonly [key: string]: undefined });

const requestConfirm = Effect.fn("ConfirmToolkit.requestConfirm")(function* (confirmUrl: string) {
  const { thread } = yield* McpInvocationContext.requireThreadScope(
    yield* McpInvocationContext.McpInvocationContext,
    "request_confirm",
  );
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const { threadId } = thread;
  const records = threads
    .getThreadRecords(threadId, ["runs", "turnItems"], {
      turnItemTypes: ["secret_request"],
      messageRoles: [],
    })
    .pipe(Effect.mapError((cause) => failure("orchestration_error", cause.message)));
  const run = ThreadManagementService.latestActiveRun(yield* records);
  if (
    run === undefined ||
    run.rootNodeId === null ||
    run.providerInstanceId !== thread.providerInstanceId
  ) {
    return yield* failure(
      "parent_not_active",
      "Asking to confirm requires an active run owned by this MCP provider session.",
    );
  }
  const { id: runId, rootNodeId: nodeId } = run;
  const turnItemId = TurnItemId.make(
    `turn-item:confirm-request:${runId}:${yield* Clock.currentTimeMillis}`,
  );
  const record = (secretStatus: "pending" | "saved" | "declined" | "cancelled", label: string) =>
    threads
      .dispatch({
        type: "secret_request.record",
        commandId: CommandId.make(`${turnItemId}:${secretStatus}`),
        threadId,
        runId,
        nodeId,
        turnItemId,
        label,
        reason: "",
        confirmUrl,
        secretStatus,
      })
      .pipe(Effect.mapError((cause) => failure("orchestration_error", cause.message)));

  // The card that sets a device up is the device's own business: no answer to wait for.
  if (confirmUrl.endsWith("/devices")) {
    yield* record("saved", "Set up a device to confirm with");
    return { status: "shown" as const };
  }

  const standing = askArchive(confirmUrl, { type: "standing" });
  const first = yield* standing.pipe(
    Effect.mapError((error) => failure("orchestration_error", error.message)),
  );
  if (first.status !== 200) {
    return yield* failure(
      "invalid_request",
      readAnswer(first).error ?? `The archive answered ${first.status}.`,
    );
  }

  const ended = Effect.gen(function* () {
    while (true) {
      // A missed look is looked at again: only the archive knows the outcome.
      const reply = yield* standing.pipe(Effect.option);
      if (Option.isSome(reply)) {
        const answer = readAnswer(reply.value);
        if (answer.state === "ended") return answer;
      }
      const now = yield* records;
      const current = now.runs.find((candidate) => candidate.id === runId);
      const item = now.turnItems.find((candidate) => candidate.id === turnItemId);
      if (
        current === undefined ||
        ThreadManagementService.isTerminalRunStatus(current.status) ||
        current.rootNodeId !== nodeId ||
        (item?.type === "secret_request" && item.secretStatus !== "pending")
      ) {
        return null;
      }
      yield* Effect.sleep("2 seconds");
    }
  }).pipe(Effect.timeoutOption(WAIT));
  const title = "Confirm to send an email";
  const answered = yield* Effect.acquireUseRelease(
    record("pending", title),
    () => ended,
    (_, exit) =>
      Exit.isSuccess(exit) && Option.isSome(exit.value) && exit.value.value !== null
        ? Effect.void
        : record("cancelled", title).pipe(Effect.ignore),
  );
  if (Option.isNone(answered)) return { status: "timed_out" as const, note: STILL_WAITING };
  const answer = answered.value;
  if (answer === null) return { status: "cancelled" as const, note: STILL_WAITING };
  const { outcome, said } = answer;
  yield* record(outcome === "not-done" ? "declined" : "saved", said?.trim() || "Ended");
  return {
    status: "ended" as const,
    ...(outcome === undefined ? {} : { outcome }),
    ...(said === undefined ? {} : { said }),
  };
});

export const layer = McpToolAccess.toLayer(ConfirmToolkit, {
  request_confirm: McpToolAccess.actsAsCaller(({ confirm }) => requestConfirm(confirm)),
});
