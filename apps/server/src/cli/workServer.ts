import { AuthEnvironmentMaintainScope } from "@t3tools/contracts";
import { WORK_COMMAND_PATH } from "@t3tools/contracts/work";
import type { WorkCommand } from "@t3tools/work-engine/commands";
import type { CommandResult } from "@t3tools/work-engine/Engine";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NetService from "@t3tools/shared/Net";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { withServerSession } from "./thread.ts";
import { WorkCommandFailed, WorkCommandRefused, WorkServerGone } from "./work.ts";

const Refusal = Schema.Struct({ rule: Schema.String, detail: Schema.String });
const decodeRefusal = Schema.decodeUnknownOption(Refusal);
const decodeResult = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

/**
 * Sends one command to the running server over its local route, signed in for this command
 * only. Loaded on demand: it brings the server's auth with it, which a read never needs.
 */
export const sendToServer = (
  flags: { readonly baseDir: Option.Option<string> },
  command: WorkCommand,
  requestId: string,
) =>
  withServerSession(
    // Logs go to stdout, where this command prints its result, so they stay quiet either way.
    { baseDir: flags.baseDir, json: true },
    (auth) =>
      auth.issueSession({
        scopes: [AuthEnvironmentMaintainScope],
        ttl: Duration.minutes(10),
        label: "t3 work",
      }),
    Effect.fn("cli.work.sendToServer")(function* ({ origin, token }) {
      const response = yield* HttpClientRequest.post(new URL(WORK_COMMAND_PATH, origin)).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyJsonUnsafe({ command, requestId }),
        (yield* HttpClient.HttpClient).execute,
        Effect.mapError((cause) => new WorkServerGone({ cause })),
      );
      const unreadable = new WorkCommandFailed({
        detail: `The server answered HTTP ${response.status}, but its reply could not be read. Send the command again with --request-id ${requestId} to learn what happened.`,
      });
      if (response.status === 404) {
        return yield* new WorkCommandFailed({
          detail:
            "The running T3 Code server has no work record: it is older than this t3. Restart T3 Code, then retry.",
        });
      }
      if (response.status === 200) {
        const result = decodeResult(yield* response.json.pipe(Effect.mapError(() => unreadable)));
        if (Option.isNone(result)) return yield* unreadable;
        return result.value satisfies CommandResult;
      }
      if (response.status === 409) {
        const refusal = decodeRefusal(yield* response.json.pipe(Effect.mapError(() => unreadable)));
        if (Option.isNone(refusal)) return yield* unreadable;
        return yield* new WorkCommandRefused(refusal.value);
      }
      const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
      return yield* new WorkCommandFailed({
        detail: detail.trim() || `The server answered HTTP ${response.status}.`,
      });
    }),
  ).pipe(
    Effect.provide(Layer.mergeAll(FetchHttpClient.layer, NodeCrypto.layer, NetService.layer)),
    // It stopped between this command finding it and signing in to it.
    Effect.catchTags({ ThreadServerNotRunningError: () => Effect.fail(new WorkServerGone()) }),
  );
