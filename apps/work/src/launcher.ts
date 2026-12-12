import { WORK_SOCKET_FILE, type WorkGreeting } from "@t3tools/work-client/protocol";
import * as WorkClient from "@t3tools/work-client/WorkClient";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** What Activity Monitor and the launcher's list show. */
const PROCESS_NAME = "T3 Work Record";
const BUNDLE_FILE = "t3-work.mjs";
const BUILDS_KEPT = 3;

/** A launcher job: its name, and the folder whose jobs the Mac starts at login. */
export interface WorkJob {
  readonly label: string;
  readonly agentsDir: string;
}

export const liveJob = Effect.gen(function* () {
  const path = yield* Path.Path;
  const agentsDir = path.join(yield* HostProcess.HomeDirectory, "Library", "LaunchAgents");
  return { label: "local.t3-work-record", agentsDir } satisfies WorkJob;
});

export class WorkLauncherError extends Schema.TaggedError<WorkLauncherError>()(
  "WorkLauncherError",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.detail;
  }
}

const BuildInfo = Schema.Struct({
  commit: Schema.String,
  node: Schema.String,
  installedAt: Schema.String,
});
type BuildInfo = typeof BuildInfo.Type;
const BuildInfoJson = Schema.fromJsonString(BuildInfo);
const readBuildInfo = Schema.decodeEffect(BuildInfoJson);
const writeBuildInfo = Schema.encodeEffect(BuildInfoJson);

const layoutOf = Effect.fn("work.layoutOf")(function* (home: string, job: WorkJob) {
  const path = yield* Path.Path;
  const root = path.join(home, "work");
  const current = path.join(root, "current");
  return {
    root,
    builds: path.join(root, "builds"),
    current,
    program: path.join(current, PROCESS_NAME),
    bundle: path.join(current, BUNDLE_FILE),
    log: path.join(root, "program.log"),
    command: path.join(home, "bin", "t3-work"),
    plist: path.join(job.agentsDir, `${job.label}.plist`),
    stateDir: path.join(home, "userdata"),
    socket: path.join(home, "userdata", WORK_SOCKET_FILE),
  };
});
type Layout = Effect.Success<ReturnType<typeof layoutOf>>;

const run = Effect.fn("work.run")(
  function* (command: string, args: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(ChildProcess.make(command, args));
    const output = yield* Stream.mkString(Stream.decodeText(child.all));
    return { code: Number(yield* child.exitCode), output };
  },
  Effect.scoped,
  (effect, command) =>
    effect.pipe(
      Effect.mapError(
        (cause) => new WorkLauncherError({ detail: `Could not run ${command}.`, cause }),
      ),
    ),
);

const must = Effect.fn("work.must")(function* (command: string, args: ReadonlyArray<string>) {
  const { code, output } = yield* run(command, args);
  if (code === 0) return output;
  return yield* new WorkLauncherError({
    detail: `\`${command} ${args[0]}\` failed with code ${code}: ${output.trim()}`,
  });
});

const domain = Effect.map(HostProcess.UserId, (uid) => `gui/${uid}`);

/** Stops the job and waits until its process is gone. Not being loaded is fine. */
const unload = Effect.fn("work.unload")(function* (job: WorkJob) {
  yield* run("/bin/launchctl", ["bootout", "--wait", `${yield* domain}/${job.label}`]);
});

const load = Effect.fn("work.load")(function* (job: WorkJob, layout: Layout) {
  const gui = yield* domain;
  const overrides = yield* run("/bin/launchctl", ["print-disabled", gui]);
  if (overrides.output.includes(`"${job.label}" => disabled`)) {
    // A job someone switched off with `launchctl disable` refuses to load until this.
    yield* must("/bin/launchctl", ["enable", `${gui}/${job.label}`]);
  }
  yield* must("/bin/launchctl", ["bootstrap", gui, layout.plist]);
});

const greeting = Effect.fn("work.greeting")(function* (layout: Layout) {
  return yield* WorkClient.connect(layout.socket).pipe(
    Effect.map((connection) => connection.greeting),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.fail(new WorkClient.WorkProgramAway({})),
    }),
  );
});

/** The program of this build, up and with its record open. */
const awaitBuild = Effect.fn("work.awaitBuild")(function* (layout: Layout, commit: string) {
  const answer = yield* greeting(layout).pipe(
    Effect.retry({
      while: (error) => error._tag === "WorkProgramAway",
      schedule: Schedule.spaced(Duration.millis(100)).pipe(
        Schedule.upTo({ duration: "10 seconds" }),
      ),
    }),
    Effect.catchTags({
      WorkProgramAway: () =>
        Effect.fail(
          new WorkLauncherError({
            detail: `nothing answered for 10 seconds. The log is ${layout.log}.`,
          }),
        ),
    }),
  );
  if (answer.problem !== null) {
    return yield* new WorkLauncherError({ detail: answer.problem });
  }
  if (answer.build !== commit) {
    return yield* new WorkLauncherError({
      detail: `Build ${answer.build} answers, not the one just installed (${commit}).`,
    });
  }
  return answer;
});

/** Points `current` at a build in one step, so no caller ever finds it missing. */
const point = Effect.fn("work.point")(function* (layout: Layout, build: string) {
  const fs = yield* FileSystem.FileSystem;
  const next = `${layout.current}.next`;
  yield* fs.remove(next, { force: true });
  yield* fs.symlink(build, next);
  yield* fs.rename(next, layout.current);
});

const currentBuild = Effect.fn("work.currentBuild")(function* (layout: Layout) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const build = yield* fs.readLink(layout.current).pipe(Effect.option);
  if (Option.isNone(build)) return undefined;
  const info = yield* fs
    .readFileString(path.join(build.value, "build.json"))
    .pipe(Effect.flatMap(readBuildInfo), Effect.option);
  return Option.isNone(info) ? undefined : { path: build.value, info: info.value };
});

const xml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * Interactive, because callers wait on its answers and the Mac slows background jobs down.
 * Umask 63 is 077: everything it writes is the user's alone.
 */
const plistOf = (
  job: WorkJob,
  layout: Layout,
  home: string,
) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(job.label)}</string>
  <key>ProgramArguments</key>
  <array>
${[layout.program, layout.bundle, "serve", "--base-dir", home].map((word) => `    <string>${xml(word)}</string>`).join("\n")}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>ExitTimeOut</key>
  <integer>10</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>Umask</key>
  <integer>63</integer>
  <key>StandardOutPath</key>
  <string>${xml(layout.log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(layout.log)}</string>
</dict>
</plist>
`;

const word = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

const commandOf = (layout: Layout, home: string) => `#!/bin/sh
# Written by \`t3-work install\`. Runs the installed build against this T3 home.
export T3CODE_HOME=${word(home)}
exec ${word(layout.program)} ${word(layout.bundle)} "$@"
`;

/** A folder that holds everything one build needs, so it runs after T3 and Node have moved on. */
const layDown = Effect.fn("work.layDown")(function* (input: {
  readonly layout: Layout;
  readonly label: string;
  readonly bundle: string;
  readonly commit: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { layout } = input;
  const installedAt = DateTime.formatIso(yield* DateTime.now);
  const build = path.join(layout.builds, `${installedAt.replaceAll(/[-:.]/g, "")}-${input.commit}`);
  const program = path.join(build, PROCESS_NAME);
  const info: BuildInfo = { commit: input.commit, node: process.version, installedAt };
  const previous = yield* currentBuild(layout);
  yield* Effect.acquireRelease(fs.makeDirectory(build, { recursive: true }), (_, exit) =>
    Effect.gen(function* () {
      if (Exit.isSuccess(exit) || (yield* currentBuild(layout))?.path === build) return;
      yield* Effect.ignore(fs.remove(build, { recursive: true }));
    }),
  );
  yield* fs.copyFile(input.bundle, path.join(build, BUNDLE_FILE));
  if (previous?.info.node === process.version) {
    // The same Node: one more name for the copy already there, not another 150 MB.
    yield* fs.link(path.join(previous.path, PROCESS_NAME), program);
  } else {
    yield* must("/bin/cp", ["-c", process.execPath, program]);
    // Node's own signature would have the Mac's background list name Node's makers instead.
    yield* must("/usr/bin/codesign", [
      "--force",
      "--sign",
      "-",
      "--identifier",
      input.label,
      program,
    ]);
  }
  yield* fs.writeFileString(path.join(build, "build.json"), `${yield* writeBuildInfo(info)}\n`);
  yield* must(program, [path.join(build, BUNDLE_FILE), "--version"]);
  return { build, previous };
});

const prune = Effect.fn("work.prune")(function* (layout: Layout) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const builds = (yield* fs.readDirectory(layout.builds)).sort();
  yield* Effect.forEach(
    builds.slice(0, Math.max(0, builds.length - BUILDS_KEPT)),
    (name) => fs.remove(path.join(layout.builds, name), { recursive: true }),
    { discard: true },
  );
});

const isLauncherError = Schema.is(WorkLauncherError);

const asLauncherError = (what: string) =>
  Effect.mapError((cause: { readonly message: string }) =>
    isLauncherError(cause)
      ? cause
      : new WorkLauncherError({ detail: `${what}: ${cause.message}`, cause }),
  );

/**
 * Installs this build and swaps it in: stop the old program, move `current`, start the new one.
 * A build that does not come up is taken out again and the one before it is put back.
 */
export const install = Effect.fn("work.install")(
  function* (input: {
    readonly home: string;
    readonly job: WorkJob;
    readonly bundle: string;
    readonly commit: string;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const layout = yield* layoutOf(input.home, input.job);
    if (!(yield* fs.exists(layout.stateDir))) {
      return yield* new WorkLauncherError({
        detail: `${input.home} is not a T3 home: it has no userdata folder. Nothing was changed.`,
      });
    }
    const { build, previous } = yield* layDown({
      layout,
      label: input.job.label,
      bundle: input.bundle,
      commit: input.commit,
    });
    yield* fs.makeDirectory(input.job.agentsDir, { recursive: true });
    yield* fs.makeDirectory(path.dirname(layout.command), { recursive: true });
    const swap = Effect.fnUntraced(function* (target: string) {
      yield* unload(input.job);
      yield* point(layout, target);
      yield* fs.writeFileString(layout.plist, plistOf(input.job, layout, input.home));
      yield* load(input.job, layout);
    });
    const takeOut = Effect.gen(function* () {
      yield* unload(input.job);
      yield* fs.remove(layout.plist, { force: true });
      yield* fs.remove(layout.current, { force: true });
    });
    // Half a swap would leave the record with no program until the next login, so only the wait
    // for the new build can be interrupted, and that takes it out again like any failure.
    const answer = yield* Effect.uninterruptibleMask((restore) =>
      swap(build).pipe(
        Effect.andThen(restore(awaitBuild(layout, input.commit))),
        Effect.onInterrupt(() => (previous === undefined ? takeOut : swap(previous.path))),
        Effect.catch((failure) =>
          Effect.gen(function* () {
            const why = `The new build (${input.commit}) did not come up: ${failure.message}`;
            if (previous === undefined) {
              yield* takeOut;
              return yield* new WorkLauncherError({ detail: `${why} It was taken out again.` });
            }
            const back = yield* swap(previous.path).pipe(
              Effect.andThen(awaitBuild(layout, previous.info.commit)),
              // Only this installer cannot talk to it: it is up, and its own callers can.
              Effect.catchTags({ WorkProtocolMismatch: () => Effect.void }),
              Effect.result,
            );
            return yield* new WorkLauncherError({
              detail:
                back._tag === "Success"
                  ? `${why} The build before it (${previous.info.commit}) is running again.`
                  : `${why} The build before it did not come back either: ${back.failure.message}`,
            });
          }),
        ),
      ),
    );
    yield* fs
      .writeFileString(layout.command, commandOf(layout, input.home), { mode: 0o755 })
      .pipe(
        Effect.andThen(prune(layout)),
        asLauncherError("The new build is running, but the install did not finish"),
      );
    return { build, greeting: answer, command: layout.command, plist: layout.plist };
  },
  Effect.scoped,
  asLauncherError("The program was not installed"),
);

/** Takes out the job, the command and every build. The record and its backups are not touched. */
export const uninstall = Effect.fn("work.uninstall")(function* (input: {
  readonly home: string;
  readonly job: WorkJob;
}) {
  const fs = yield* FileSystem.FileSystem;
  const layout = yield* layoutOf(input.home, input.job);
  yield* unload(input.job);
  yield* Effect.forEach(
    [layout.plist, layout.command, layout.root, layout.socket],
    (target) => fs.remove(target, { recursive: true, force: true }),
    { discard: true },
  );
}, asLauncherError("The program was not fully removed"));

export interface WorkStatus {
  readonly ok: boolean;
  readonly problems: ReadonlyArray<string>;
  readonly job: { readonly label: string; readonly loaded: boolean; readonly starts: number };
  readonly installed: BuildInfo | null;
  readonly program: WorkGreeting | null;
  readonly check: { readonly lastCheckedAt: string | null; readonly findings: number } | null;
}

/** What is wrong with the program, said even when callers work around it being down. */
export const status = Effect.fn("work.status")(function* (input: {
  readonly home: string;
  readonly job: WorkJob;
}) {
  const layout = yield* layoutOf(input.home, input.job);
  const installed = (yield* currentBuild(layout))?.info ?? null;
  const print = yield* run("/bin/launchctl", ["print", `${yield* domain}/${input.job.label}`]);
  const loaded = print.code === 0;
  const starts = Number(/^\s*runs = (\d+)/m.exec(print.output)?.[1] ?? 0);
  const asked = yield* WorkClient.connect(layout.socket).pipe(
    Effect.flatMap(({ client, greeting }) =>
      Effect.map(Effect.option(client.view()), (view) => ({ greeting, view })),
    ),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.fail(new WorkClient.WorkProgramAway({})),
    }),
    Effect.result,
  );
  const program = asked._tag === "Success" ? asked.success.greeting : null;
  const check =
    asked._tag === "Success" && Option.isSome(asked.success.view)
      ? {
          lastCheckedAt: asked.success.view.value.check.lastCheckedAt,
          findings: asked.success.view.value.check.findings.length,
        }
      : null;
  const overdue = DateTime.subtract(yield* DateTime.now, { days: 2 });
  const problems = [
    installed === null ? "It is not installed." : null,
    loaded ? null : `The Mac's launcher has no job ${input.job.label} loaded.`,
    asked._tag === "Failure"
      ? asked.failure._tag === "WorkProgramAway"
        ? `Nothing answers at ${layout.socket}. Its log is ${layout.log}.`
        : asked.failure.message
      : null,
    program?.problem ?? null,
    program !== null && installed !== null && program.build !== installed.commit
      ? `Build ${program.build} is running, but ${installed.commit} is installed.`
      : null,
    check !== null &&
    (check.lastCheckedAt === null ||
      DateTime.isLessThan(DateTime.makeUnsafe(check.lastCheckedAt), overdue))
      ? `The morning check last ran ${check.lastCheckedAt ?? "never"}.`
      : null,
  ].filter((problem) => problem !== null);
  return {
    ok: problems.length === 0,
    problems,
    job: { label: input.job.label, loaded, starts },
    installed,
    program,
    check,
  } satisfies WorkStatus;
}, asLauncherError("The program's state could not be read"));
