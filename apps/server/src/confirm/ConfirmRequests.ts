// Fork: carries a confirm card's asks between the device that shows it and the archive that
// checks them. Nothing here is trusted: the archive acts only on an enrolled device's signature.
import {
  ConfirmRequestError,
  ConfirmRequestUrl,
  type ConfirmRequestAsk,
  type ConfirmRequestAskInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

const isConfirmUrl = Schema.is(ConfirmRequestUrl);

/** The archive's `devices` address, beside its requests to send. */
const devicesUrl = (confirmUrl: string) =>
  confirmUrl.replace(/\/(?:sends\/\d+|devices)$/, "/devices");

function requestFor(confirmUrl: string, ask: ConfirmRequestAsk) {
  const post = (url: string, body: Record<string, string> = {}) =>
    HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(body));
  switch (ask.type) {
    case "standing":
      return HttpClientRequest.get(confirmUrl);
    case "reject":
    case "stop":
      return post(`${confirmUrl}/${ask.type}`);
    case "confirm":
      return post(`${confirmUrl}/confirm`, { device: ask.device, signature: ask.signature });
    case "enroll":
      return post(devicesUrl(confirmUrl), { name: ask.name, publicKey: ask.publicKey });
    case "device":
      return HttpClientRequest.get(`${devicesUrl(confirmUrl)}/${encodeURIComponent(ask.device)}`);
  }
}

export const askArchive = Effect.fn("ConfirmRequests.askArchive")(
  function* (confirmUrl: string, ask: ConfirmRequestAsk) {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(requestFor(confirmUrl, ask));
    return { status: response.status, body: yield* response.text };
  },
  Effect.timeout("15 seconds"),
  Effect.mapError((cause) => new ConfirmRequestError({ reason: "unreachable", cause })),
  // A redirect could leave the one kind of address a card may reach.
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
  Effect.provide(FetchHttpClient.layer),
);

/** A client names its card, never an address: the card's own is the only one reached. */
export const askForCard = Effect.fn("ConfirmRequests.askForCard")(function* (
  input: ConfirmRequestAskInput,
) {
  yield* Effect.annotateCurrentSpan({
    "orchestration_v2.thread_id": input.threadId,
    "confirm_request.ask": input.ask.type,
  });
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const records = yield* threads
    .getThreadRecords(input.threadId, ["turnItems"], {
      turnItemTypes: ["secret_request"],
      messageRoles: [],
    })
    .pipe(Effect.mapError((cause) => new ConfirmRequestError({ reason: "not_found", cause })));
  const item = records.turnItems.find((candidate) => candidate.id === input.turnItemId);
  if (item?.type !== "secret_request" || !isConfirmUrl(item.confirmUrl)) {
    return yield* new ConfirmRequestError({ reason: "not_found" });
  }
  return yield* askArchive(item.confirmUrl, input.ask);
});
