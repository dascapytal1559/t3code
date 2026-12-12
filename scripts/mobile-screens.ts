#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- the seed and run print progress from blocking host-side steps.
/**
 * The phone screen check: `run` compares two commits' app JavaScript screen by screen on the
 * iPhone 17 simulator, `seed` starts only the made-up server, `list` prints the screens.
 * fork/README.md, "Phone screen check", has the output contract.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { FetchHttpClient } from "effect/http";
import { Argument, Command, Flag } from "effect/cli";

import { runScreens } from "./mobile-screens/run.ts";
import { SCREENS } from "./mobile-screens/screens.ts";
import { startScreensServer } from "./mobile-screens/seed.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const DEFAULT_HOME = NodePath.join(REPO_ROOT, ".t3/screens");
const DEFAULT_LOCK = NodePath.join(NodeOS.homedir(), ".local/state/simulator.lock");
// Set on the copy of this command that runs under the lock, so it does not take it again.
const LOCK_HELD = "T3_SCREENS_LOCK_HELD";

const freePort = () =>
  Effect.callback<number>((resume) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        resume(Effect.succeed(typeof address === "object" && address ? address.port : 0)),
      );
    });
  });

const homeFlag = Flag.String("home").pipe(
  Flag.withDescription(
    "Throwaway T3 home for the seeded server; wiped at start if empty or made by this tool.",
  ),
  Flag.withDefault(DEFAULT_HOME),
);

const seedCommand = Command.make(
  "seed",
  {
    home: homeFlag,
    port: Flag.Int("port").pipe(
      Flag.withDescription("Server port; 0 picks a free one."),
      Flag.withDefault(0),
    ),
  },
  Effect.fn("mobileScreens.seed")(function* (input) {
    const server = yield* startScreensServer({
      home: NodePath.resolve(input.home),
      port: input.port || (yield* freePort()),
      log: (line) => console.log(line),
    });
    yield* Console.log(`origin: ${server.origin}`);
    yield* Console.log(`pairingUrl: ${yield* server.pairingUrl}`);
    yield* Console.log("Seeded. Ctrl-C stops the server.");
    return yield* Effect.never;
  }, Effect.scoped),
);

const listCommand = Command.make("list", {}, () =>
  Effect.forEach(SCREENS, (state) =>
    Console.log(`${state.screen}/${state.state}\t${state.title}\t${state.covers.join("; ")}`),
  ),
);

/** Runs this same command again under `lockf`, so only one check drives the simulator at a time. */
function rerunUnderLock(lock: string) {
  const result = NodeChildProcess.spawnSync(
    "/usr/bin/lockf",
    ["-k", "-t", "1200", lock, process.execPath, ...process.execArgv, ...process.argv.slice(1)],
    { stdio: "inherit", env: { ...process.env, [LOCK_HELD]: "1" } },
  );
  return result.status ?? 1;
}

const runCommand = Command.make(
  "run",
  {
    before: Flag.String("before").pipe(
      Flag.withDescription("Commit whose app JavaScript is the before side, usually main."),
      Flag.withDefault("main"),
    ),
    after: Flag.String("after").pipe(
      Flag.withDescription(
        "Commit for the after side. Default: the checkout as it is, uncommitted edits included.",
      ),
      Flag.optional,
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription("Folder for review.html, changes.tsv, audit.json and marks.tsv."),
    ),
    home: homeFlag,
    agentDevice: Flag.String("agent-device").pipe(
      Flag.withDescription(
        "device_open's agentDevice.command. Default: this checkout's agent-device.",
      ),
      Flag.optional,
    ),
    targetArgs: Argument.String("agent-device-arg").pipe(
      Argument.withDescription("device_open's targetArgs, after `--`; they follow every command."),
      Argument.variadic(),
    ),
    udid: Flag.String("udid").pipe(
      Flag.withDescription("Simulator id. Default: the booted iPhone 17."),
      Flag.optional,
    ),
    only: Flag.String("only").pipe(
      Flag.withDescription("Comma-separated screen/state pairs from `list`. Default: all."),
      Flag.withDefault(""),
    ),
    themes: Flag.String("themes").pipe(
      Flag.withDescription("Comma-separated themes: light, dark."),
      Flag.withDefault("light,dark"),
    ),
    lock: Flag.String("lock").pipe(
      Flag.withDescription(
        `Simulator lock to hold while running, or "none". Default: ${DEFAULT_LOCK.replace(NodeOS.homedir(), "~")}.`,
      ),
      Flag.withDefault(DEFAULT_LOCK),
    ),
  },
  Effect.fn("mobileScreens.runCommand")(function* (input) {
    const lockHeld = yield* Config.Boolean(LOCK_HELD).pipe(Config.withDefault(false));
    if (input.lock !== "none" && !lockHeld) {
      process.exitCode = rerunUnderLock(input.lock);
      return;
    }
    const themes = input.themes.split(",").map((theme) => theme.trim());
    const unknown = themes.filter((theme) => theme !== "light" && theme !== "dark");
    if (unknown.length > 0)
      return yield* Effect.die(new Error(`Unknown theme: ${unknown.join(", ")}`));
    const ok = yield* runScreens({
      before: input.before,
      after: Option.getOrUndefined(input.after),
      out: input.out,
      home: input.home,
      agentDevice: Option.getOrUndefined(input.agentDevice),
      targetArgs: input.targetArgs,
      udid: Option.getOrUndefined(input.udid),
      only: input.only
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
      themes: themes as ReadonlyArray<"light" | "dark">,
    });
    if (!ok) process.exitCode = 1;
  }, Effect.scoped),
);

const mobileScreensCommand = Command.make("mobile-screens").pipe(
  Command.withSubcommands([runCommand, seedCommand, listCommand]),
);

if (import.meta.main) {
  Command.run(mobileScreensCommand, { version: "0.0.0" }).pipe(
    Effect.provide([NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer]),
    NodeRuntime.runMain,
  );
}
