#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as References from "effect/References";
import * as Runtime from "effect/Runtime";
import { Command } from "effect/cli";

import { homeOf, locationFlags, print, report, stateDirOf, WorkCommandFailed } from "./cli.ts";
import * as Launcher from "./launcher.ts";
import { recordCommands } from "./recordCommands.ts";
import { serve } from "./serve.ts";

declare const __T3_WORK_COMMIT__: string | undefined;

/** The commit this was built from; "source" when it runs unbuilt. */
const COMMIT = typeof __T3_WORK_COMMIT__ === "string" ? __T3_WORK_COMMIT__ : "source";

const serveCommand = Command.make("serve", { baseDir: locationFlags.baseDir }).pipe(
  Command.withDescription(
    "Open the record and answer for it until stopped. The launcher runs this.",
  ),
  Command.withHandler(({ baseDir }) =>
    Effect.gen(function* () {
      const home = yield* homeOf(baseDir);
      yield* serve({ stateDir: yield* stateDirOf(home), build: COMMIT });
      return yield* Effect.never;
    }).pipe(report({ baseDir, json: false })),
  ),
);

const installCommand = Command.make("install", { baseDir: locationFlags.baseDir }).pipe(
  Command.withDescription(
    "Install this build and have the Mac's launcher keep it running. Run it again with a newer build to update: the program is away for about half a second.",
  ),
  Command.withHandler(({ baseDir }) =>
    Effect.gen(function* () {
      const home = yield* homeOf(baseDir);
      if (COMMIT === "source") {
        return yield* new WorkCommandFailed({
          detail:
            "Build it first: `vp run --filter @t3tools/work build`, then run dist/t3-work.mjs.",
        });
      }
      const job = yield* Launcher.liveJob;
      const done = yield* Launcher.install({
        home,
        job,
        bundle: import.meta.filename,
        commit: COMMIT,
      });
      yield* Console.log(
        [
          `Build ${done.greeting.build} is up as process ${done.greeting.pid}.`,
          `Command: ${done.command}`,
          `Launcher job: ${job.label} (${done.plist})`,
        ].join("\n"),
      );
    }).pipe(report({ baseDir, json: false })),
  ),
);

const uninstallCommand = Command.make("uninstall", { baseDir: locationFlags.baseDir }).pipe(
  Command.withDescription(
    "Stop the program and take out its launcher job, its command and its builds. The record stays.",
  ),
  Command.withHandler(({ baseDir }) =>
    Effect.gen(function* () {
      const home = yield* homeOf(baseDir);
      yield* Launcher.uninstall({ home, job: yield* Launcher.liveJob });
      yield* Console.log("The program is gone. The record and its backups are where they were.");
    }).pipe(report({ baseDir, json: false })),
  ),
);

const statusCommand = Command.make("status", locationFlags).pipe(
  Command.withDescription("Say whether the program is up and well. Exits 1 when it is not."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const home = yield* homeOf(flags.baseDir);
      const found = yield* Launcher.status({ home, job: yield* Launcher.liveJob });
      const up =
        found.program === null
          ? "The program is down."
          : `Up since ${found.program.startedAt}: build ${found.program.build}, process ${found.program.pid}.`;
      const check =
        found.check === null
          ? []
          : [
              `Last check ${found.check.lastCheckedAt ?? "never"}, ${found.check.findings} findings open.`,
            ];
      yield* print(flags, found, () => [up, ...check, ...found.problems]);
      return found.ok;
    }).pipe(
      report(flags),
      // Exit 1, with the reasons already said.
      Effect.filterOrFail(
        (ok) => ok,
        () => new WorkCommandFailed({ detail: "The program is not well." }),
      ),
    ),
  ),
);

Command.run(
  Command.make("t3-work").pipe(
    Command.withDescription(
      "Read and change the work record: the tasks, what each waits on, and the questions put to the user. Its own program keeps it; `install` sets that up and `status` says how it is.",
    ),
    Command.withSubcommands([
      ...recordCommands,
      statusCommand,
      installCommand,
      uninstallCommand,
      serveCommand,
    ]),
  ),
  { version: COMMIT },
).pipe(
  Effect.scoped,
  Effect.provide(NodeServices.layer),
  // runMain reports with console.log, which would corrupt --json on stdout.
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause) || !Runtime.getErrorReported(Cause.squash(cause))
      ? Effect.void
      : Effect.logError(cause),
  ),
  Effect.provideService(References.LogToStderr, true),
  NodeRuntime.runMain({ disableErrorReporting: true }),
);
