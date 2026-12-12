#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import { Command, Flag } from "effect/cli";

import * as Launcher from "./launcher.ts";
import { serve } from "./serve.ts";

declare const __T3_WORK_COMMIT__: string | undefined;

/** The commit this was built from; "source" when it runs unbuilt. */
const COMMIT = typeof __T3_WORK_COMMIT__ === "string" ? __T3_WORK_COMMIT__ : "source";

class WorkProgramNotReady extends Schema.TaggedError<WorkProgramNotReady>()("WorkProgramNotReady", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** Exit 1, with the reason already said. */
class WorkProgramUnwell extends Schema.TaggedError<WorkProgramUnwell>()("WorkProgramUnwell", {
  cause: Schema.optional(Schema.Defect()),
}) {
  override readonly [Runtime.errorReported] = false;
}

const homeFlag = Flag.String("base-dir").pipe(
  Flag.withDescription("The T3 home whose record this is (equivalent to T3CODE_HOME)."),
  Flag.optional,
);

const homeOf = Effect.fn("work.homeOf")(function* (flag: Option.Option<string>) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const fromEnvironment = yield* Config.String("T3CODE_HOME").pipe(Config.option);
  const home = Option.getOrUndefined(Option.orElse(flag, () => fromEnvironment));
  if (home === undefined || home.trim() === "") {
    return yield* new WorkProgramNotReady({
      detail: "Name the T3 home this is for with --base-dir.",
    });
  }
  const resolved = path.resolve(home);
  if (!(yield* fs.exists(resolved))) {
    return yield* new WorkProgramNotReady({ detail: `There is no folder ${resolved}.` });
  }
  return resolved;
});

/** Says what went wrong in one sentence. The program's own log keeps the whole cause. */
const plainly = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) => Console.error(error.message)),
    Effect.mapError((cause) => new WorkProgramUnwell({ cause })),
  );

const serveCommand = Command.make("serve", { baseDir: homeFlag }).pipe(
  Command.withDescription(
    "Open the record and answer for it until stopped. The launcher runs this.",
  ),
  Command.withHandler(({ baseDir }) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const home = yield* homeOf(baseDir);
      yield* serve({ stateDir: path.join(home, "userdata"), build: COMMIT });
      return yield* Effect.never;
    }),
  ),
);

const installCommand = Command.make("install", { baseDir: homeFlag }).pipe(
  Command.withDescription(
    "Install this build and have the Mac's launcher keep it running. Run it again with a newer build to update: the program is away for about half a second.",
  ),
  Command.withHandler(({ baseDir }) =>
    Effect.gen(function* () {
      const home = yield* homeOf(baseDir);
      if (COMMIT === "source") {
        return yield* new WorkProgramNotReady({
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
    }).pipe(plainly),
  ),
);

const uninstallCommand = Command.make("uninstall", { baseDir: homeFlag }).pipe(
  Command.withDescription(
    "Stop the program and take out its launcher job, its command and its builds. The record stays.",
  ),
  Command.withHandler(({ baseDir }) =>
    Effect.gen(function* () {
      const home = yield* homeOf(baseDir);
      yield* Launcher.uninstall({ home, job: yield* Launcher.liveJob });
      yield* Console.log("The program is gone. The record and its backups are where they were.");
    }).pipe(plainly),
  ),
);

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const statusCommand = Command.make("status", {
  baseDir: homeFlag,
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print JSON instead of text."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Say whether the program is up and well. Exits 1 when it is not."),
  Command.withHandler(({ baseDir, json }) =>
    Effect.gen(function* () {
      const home = yield* homeOf(baseDir);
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
      yield* Console.log(
        json ? yield* encodeJson(found) : [up, ...check, ...found.problems].join("\n"),
      );
      return found.ok;
    }).pipe(
      plainly,
      Effect.filterOrFail(
        (ok) => ok,
        () => new WorkProgramUnwell(),
      ),
    ),
  ),
);

Command.run(
  Command.make("t3-work").pipe(
    Command.withDescription("The work record's own program."),
    Command.withSubcommands([serveCommand, installCommand, uninstallCommand, statusCommand]),
  ),
  { version: COMMIT },
).pipe(Effect.scoped, Effect.provide(NodeServices.layer), NodeRuntime.runMain);
