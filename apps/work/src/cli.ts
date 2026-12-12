import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import { Flag } from "effect/cli";

import { WORK_COMMAND_FILE } from "@t3tools/work-client/protocol";
import { WorkRefused } from "@t3tools/work-engine/commands";

/** What every `t3-work` command shares: its flags, its home, and how it says what went wrong. */

export class WorkCommandFailed extends Schema.TaggedError<WorkCommandFailed>()(
  "WorkCommandFailed",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override readonly [Runtime.errorReported] = false;
  override get message(): string {
    return this.detail;
  }
}

/** Exit code 2 lets a script tell "the record said no" apart from a failed run. */
export class WorkCommandRefused extends Schema.TaggedError<WorkCommandRefused>()(
  "WorkCommandRefused",
  { rule: Schema.String, detail: Schema.String },
) {
  override readonly [Runtime.errorReported] = false;
  override readonly [Runtime.errorExitCode] = 2;
  override get message(): string {
    return `Refused (${this.rule}): ${this.detail}`;
  }
}

export const locationFlags = {
  baseDir: Flag.String("base-dir").pipe(
    Flag.withDescription("The T3 home whose record this is (equivalent to T3CODE_HOME)."),
    Flag.optional,
  ),
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print JSON instead of text."),
    Flag.withDefault(false),
  ),
} as const;

export interface LocationFlags {
  readonly baseDir: Option.Option<string>;
  readonly json: boolean;
}

/** Never guessed: the installed command names its own home, so only an uninstalled one can ask. */
export const homeOf = Effect.fn("work.homeOf")(function* (flag: Option.Option<string>) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const fromEnvironment = yield* Config.String("T3CODE_HOME").pipe(Config.option);
  const home = Option.getOrUndefined(Option.orElse(flag, () => fromEnvironment));
  if (home === undefined || home.trim() === "") {
    return yield* new WorkCommandFailed({
      detail: "Name the T3 home this is for with --base-dir.",
    });
  }
  const resolved = path.resolve(home);
  if (!(yield* fs.exists(resolved))) {
    return yield* new WorkCommandFailed({ detail: `There is no folder ${resolved}.` });
  }
  return resolved;
});

export const stateDirOf = Effect.fn("work.stateDirOf")(function* (home: string) {
  return (yield* Path.Path).join(home, "userdata");
});

/** Where `t3-work install` puts the command. */
export const installedCommandOf = Effect.fn("work.installedCommandOf")(function* (home: string) {
  return (yield* Path.Path).join(home, WORK_COMMAND_FILE);
});

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export const print = <A>(
  flags: LocationFlags,
  value: A,
  text: (value: A) => ReadonlyArray<string>,
) => Console.log(flags.json ? encodeJson(value) : text(value).join("\n"));

const isCliError = Schema.is(Schema.Union([WorkCommandFailed, WorkCommandRefused]));
const isRefused = Schema.is(WorkRefused);

/** Reports a failure once, on stderr, and under --json also says a refusal on stdout. */
export const report =
  (flags: LocationFlags) =>
  <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError((error): WorkCommandFailed | WorkCommandRefused =>
        isCliError(error)
          ? error
          : isRefused(error)
            ? new WorkCommandRefused({ rule: error.rule, detail: error.detail })
            : new WorkCommandFailed({ detail: error.message }),
      ),
      Effect.tapError((error) =>
        Effect.gen(function* () {
          if (flags.json && error._tag === "WorkCommandRefused") {
            yield* Console.log(encodeJson({ refused: { rule: error.rule, detail: error.detail } }));
          }
          yield* Console.error(error.message);
        }),
      ),
    );
