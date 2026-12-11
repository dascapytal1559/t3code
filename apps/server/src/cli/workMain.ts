import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import { Command } from "effect/cli";

import packageJson from "../../package.json" with { type: "json" };
import { workCommand } from "./work.ts";

/** Runs `t3 work` alone, without loading the rest of the command line. */
export function runWorkCli() {
  Command.run(Command.make("t3").pipe(Command.withSubcommands([workCommand])), {
    version: packageJson.version,
  }).pipe(
    Effect.scoped,
    Effect.provide(NodeServices.layer),
    // As in runCli: runMain reports with console.log, which would corrupt --json on stdout.
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause) || !Runtime.getErrorReported(Cause.squash(cause))
        ? Effect.void
        : Effect.logError(cause).pipe(Effect.provideService(References.LogToStderr, true)),
    ),
    NodeRuntime.runMain({ disableErrorReporting: true }),
  );
}
