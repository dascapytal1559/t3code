// oxlint-disable effecttsgo/node-builtin-import -- A software key stands in for the Secure Enclave's.
import * as NodeCrypto from "node:crypto";
import type { ConfirmRequestAsk, ConfirmRequestReply } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import {
  createConfirmCard,
  readConfirmStanding,
  type ConfirmEnrollment,
} from "./confirmRequest.ts";

const STATEMENT = {
  format: "life-archive/confirm/1",
  title: "Send this email?",
  fields: [{ name: "To", value: "Ada Sample <ada@example.com>" }],
  body: "Hello “Ada” 🙂,\n\nTwo samples.\n",
  button: "Confirm send",
  prompt: "send “Sample order” to ada@example.com",
  expires: "2026-12-13T03:54:00.000Z",
  id: "5f0c",
  sha256: "9b1d",
};
// Spaced as no serializer here would, so a copy written again has other bytes.
const RAW = JSON.stringify(STATEMENT, null, 3);
const waiting = (statement: string): ConfirmRequestReply => ({
  status: 200,
  body: JSON.stringify({ format: "life-archive/confirm/1", state: "waiting", statement }),
});

it("confirms with an enrolled key's signature over the statement's own bytes", async () => {
  const key = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const asks: Array<ConfirmRequestAsk> = [];
  let kept: ConfirmEnrollment | null = null;
  const card = createConfirmCard({
    confirmUrl: "http://127.0.0.1:4650/life-archive/api/m/mail/sends/7",
    ask: async (ask) => {
      asks.push(ask);
      switch (ask.type) {
        case "enroll":
          return { status: 200, body: '{"device":"d1","code":"7F3A","enrolled":true}' };
        case "confirm":
          return {
            status: 200,
            body: '{"format":"life-archive/confirm/1","state":"ended","outcome":"done","said":"Sent."}',
          };
        default:
          return waiting(RAW);
      }
    },
    store: {
      read: async () => kept,
      write: async (enrollment) => {
        kept = enrollment;
      },
    },
    device: {
      name: "iPhone",
      makeKey: async () => ({
        key: "kept",
        publicKey: key.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
      }),
      sign: async ({ statement }) => ({
        ok: true,
        signature: NodeCrypto.sign("sha256", Buffer.from(statement), key.privateKey).toString(
          "base64",
        ),
      }),
    },
  });
  card.start();
  await vi.waitFor(() => expect(card.getState().standing.kind).toBe("waiting"));
  await card.setUp();
  expect(card.getState().device.kind).toBe("enrolled");
  const shown = card.getState().standing;
  if (shown.kind !== "waiting") throw new Error("unreachable");
  await card.confirm(shown);
  const confirmed = asks.find((ask) => ask.type === "confirm");
  expect(confirmed?.device).toBe("d1");
  expect(
    NodeCrypto.verify(
      "sha256",
      Buffer.from(RAW),
      key.publicKey,
      Buffer.from(confirmed?.signature ?? "", "base64"),
    ),
  ).toBe(true);
  expect(card.getState().standing).toMatchObject({ kind: "ended", said: "Sent." });
});

it.each([
  ["another format", { ...STATEMENT, format: "life-archive/confirm/2" }],
  ["a missing key", { ...STATEMENT, body: undefined }],
  ["a key it does not know", { ...STATEMENT, bcc: "eve@example.com" }],
  [
    "a field key it does not know",
    { ...STATEMENT, fields: [{ name: "To", value: "ada", hidden: "eve" }] },
  ],
])("refuses a statement with %s", (_, statement) => {
  expect(readConfirmStanding(waiting(JSON.stringify(statement)))).toEqual({ kind: "update" });
});
