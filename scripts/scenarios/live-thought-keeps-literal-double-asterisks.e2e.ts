// oxlint-disable effecttsgo/node-builtin-import -- The scenario starts a local ACP fixture.
import * as NodePath from "node:path";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

// The prompt never gets a response, so the turn, and the live thought, stay on screen.
const ACP = `
import { createInterface } from "node:readline";

const sessionId = "stars-session";
const send = (frame) => console.log(JSON.stringify({ jsonrpc: "2.0", ...frame }));
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  if (id === undefined || method === undefined) continue;
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
  } else if (method === "session/new") {
    send({ id, result: { sessionId } });
  } else if (method === "session/prompt") {
    send({
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: {
            type: "text",
            text: "Compare **/*.ts, **/foo/**, and dist/**, then verify **bold**/path and (a+b)**2 = 4.",
          },
        },
      },
    });
  } else {
    send({ id, error: { code: -32601, message: "Method not found" } });
  }
}
`;

test(
  "A live thought keeps the double asterisks of globs and exponents",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.addInitScript(() => {
      localStorage.setItem(
        "t3code:client-settings:v1",
        JSON.stringify({ toolCallVisibility: "zen" }),
      );
    });
    const project = await t3.project("stars", { "agent.mjs": ACP });
    const instanceId = ProviderInstanceId.make("scenario-stars-agent");
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        yield* client["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: {
            operation: "upsert",
            instanceId,
            instance: {
              driver: ProviderDriverKind.make("acpRegistry"),
              displayName: "Stars fixture",
              enabled: true,
              config: {
                source: "local",
                commandPath: process.execPath,
                commandArgs: [NodePath.join(project, "agent.mjs")],
              },
            },
          },
        });
      }).pipe(Effect.scoped),
    );
    const { cli } = makeState(T3_HOME);
    const started = await runPromise(
      cli([
        "thread",
        "start",
        project,
        "Compare the globs.",
        "--title",
        "Compare globs",
        "--provider",
        instanceId,
        "--model",
        "default",
        "--json",
      ]),
    );
    const { threadId } = JSON.parse(started.stdout) as { threadId: string };
    await t3.open({ threadId });

    await screen
      .getByText(/^Compare \*\*/)
      .first()
      .waitFor();
    await app.screenshot("live-thought");
    // The working shimmer draws the line a second time over itself.
    await expect(
      screen
        .getByText(
          "Compare **/*.ts, **/foo/**, and dist/**, then verify bold/path and (a+b)**2 = 4.",
          { exact: true },
        )
        .first(),
    ).toBeVisible();
  },
);
