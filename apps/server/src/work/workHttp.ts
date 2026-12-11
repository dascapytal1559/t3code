import { AuthEnvironmentMaintainScope, WORK_COMMAND_PATH } from "@t3tools/contracts";
import { WorkCommand } from "@t3tools/work-engine/commands";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";

import { authenticateRawRouteWithScope } from "../auth/http.ts";
import * as WorkRecord from "./WorkRecord.ts";

// The one-time import sends both backlog files whole; every other command is a few hundred bytes.
const MAX_BODY_BYTES = 32 * 1024 * 1024;

const Body = Schema.Struct({ command: WorkCommand, requestId: Schema.String });
const decodeBody = Schema.decodeUnknownEffect(Body);

/**
 * The command line's way in while a server runs, so one process writes the record and the app
 * sees each change. A route, not an agent tool: in this phase agents read the record and
 * FirstMate's scripts, through `t3 work`, are the only writer.
 */
export const layer = HttpRouter.add(
  "POST",
  WORK_COMMAND_PATH,
  Effect.gen(function* () {
    yield* authenticateRawRouteWithScope(AuthEnvironmentMaintainScope);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* request.json.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
      Effect.flatMap(decodeBody),
      Effect.option,
    );
    if (body._tag === "None") {
      return HttpServerResponse.text(
        "The body must be {command, requestId} with a known command.",
        {
          status: 400,
        },
      );
    }
    const record = yield* WorkRecord.WorkRecord;
    return yield* record
      .execute(body.value.command, {
        door: "cli",
        actor: "t3 work",
        requestId: body.value.requestId,
      })
      .pipe(
        Effect.map((result) => HttpServerResponse.jsonUnsafe(result)),
        Effect.catchTags({
          WorkRefused: ({ rule, detail }) =>
            Effect.succeed(HttpServerResponse.jsonUnsafe({ rule, detail }, { status: 409 })),
          WorkReadError: (error) =>
            Effect.succeed(HttpServerResponse.text(error.message, { status: 500 })),
        }),
      );
  }).pipe(
    Effect.catchTags({
      EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
      EnvironmentInternalError: HttpServerRespondable.toResponse,
      EnvironmentScopeRequiredError: HttpServerRespondable.toResponse,
    }),
  ),
);
