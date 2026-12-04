// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off globalDateInEffect:off globalConsole:off globalFetch:off globalFetchInEffect:off - host-side device automation: it drives Metro, the simulator and the checkout one blocking step at a time.
/**
 * One screen-check run: for each side (before, after) seed the made-up server, put that side's
 * app files in the checkout, install the dev client for its native code when the installed one
 * differs, start Metro, reset the app, pair it and picture every listed state in light and dark.
 * Then compare the sides and write the output contract.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import type { AuditFinding, RawSnapshotData } from "../mobile-audit/diff.ts";
import { layoutFindings } from "../mobile-audit/layout.ts";
import { APP_ID, makeDevice, type Device } from "./device.ts";
import { timeMasks, withoutTimes } from "./masks.ts";
import { diffPngs, movingRegions, type Box } from "./pixels.ts";
import { writeOutputs, type AuditRow, type ShotRow } from "./report.ts";
import {
  SCREENS,
  pause,
  toBase,
  waitFor,
  type ScreenContext,
  type ScreenState,
} from "./screens.ts";
import { startScreensServer, type ScreensServer } from "./seed.ts";
import { resolveCommit, restore, swapTo } from "./swap.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
const PIXEL_DENSITY = 3;
// agent-device's normalized status bar still flickers its signal dots; nothing of the app's is
// drawn above the iPhone's safe area.
const STATUS_BAR_POINTS = 54;
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];
type Side = "before" | "after";

export interface RunInput {
  readonly before: string;
  /** Absent: the checkout as it is, uncommitted edits included. */
  readonly after: string | undefined;
  readonly out: string;
  readonly home: string;
  readonly agentDevice: string | undefined;
  readonly targetArgs: ReadonlyArray<string>;
  readonly udid: string | undefined;
  readonly only: ReadonlyArray<string>;
  readonly themes: ReadonlyArray<Theme>;
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });

/** The booted simulator named iPhone 17, read from simctl's device list. */
function bootedIphone17() {
  const list = JSON.parse(
    NodeChildProcess.execFileSync("xcrun", ["simctl", "list", "devices", "booted", "-j"], {
      encoding: "utf8",
    }),
  ) as { devices: Record<string, ReadonlyArray<{ udid: string; name: string; state: string }>> };
  const device = Object.values(list.devices)
    .flat()
    .find((candidate) => candidate.name === "iPhone 17" && candidate.state === "Booted");
  if (!device) {
    throw new Error("No booted iPhone 17. Open it with T3's device_open, then run again.");
  }
  return device.udid;
}

/**
 * Writes what a fresh app needs before launch, into its own data: the showcase scene switch, so
 * the mic shows on a simulator with no dictation, and the dev client's own preferences, so its
 * menu and floating Tools button stay off the pictures and the controls under them.
 */
function prepareApp(udid: string) {
  const container = NodeChildProcess.execFileSync(
    "xcrun",
    ["simctl", "get_app_container", udid, APP_ID, "data"],
    { encoding: "utf8" },
  ).trim();
  const caches = NodePath.join(container, "Library/Caches");
  NodeFS.mkdirSync(caches, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(caches, "T3ShowcaseScene"), "thread");
  const preferences = {
    EXDevMenuShowsAtLaunch: "NO",
    EXDevMenuShowFloatingActionButton: "NO",
    EXDevMenuIsOnboardingFinished: "YES",
  };
  for (const [key, value] of Object.entries(preferences)) {
    NodeChildProcess.execFileSync("xcrun", [
      "simctl",
      "spawn",
      udid,
      "defaults",
      "write",
      APP_ID,
      key,
      "-bool",
      value,
    ]);
  }
}

async function waitForMetro(port: number) {
  for (let attempt = 0; attempt < 240; attempt++) {
    const status = await fetch(`http://127.0.0.1:${port}/status`).then(
      (response) => response.text(),
      () => "",
    );
    if (status.includes("packager-status:running")) return;
    await pause(500);
  }
  throw new Error(`Metro never answered on ${port}.`);
}

function startMetro(port: number, log: string) {
  const output = NodeFS.openSync(log, "w");
  const child = NodeChildProcess.spawn(
    "npx",
    [
      "expo",
      "start",
      "--dev-client",
      "--scheme",
      "t3code-dev",
      "--localhost",
      "--port",
      String(port),
    ],
    {
      cwd: NodePath.join(REPO_ROOT, "apps/mobile"),
      env: { ...process.env, APP_VARIANT: "development", CI: "1", EXPO_NO_METRO_LAZY: "1" },
      stdio: ["ignore", output, output],
      detached: true,
    },
  );
  NodeFS.closeSync(output);
  return child;
}

const stopGroup = (child: NodeChildProcess.ChildProcess) => {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {}
};

class ClientInstallError extends Schema.TaggedError<
  ClientInstallError,
  { readonly brand: unique symbol }
>()("ClientInstallError", { message: Schema.String }) {}

interface ClientResult {
  readonly fingerprint: string;
  readonly installed: boolean;
  readonly source?: string;
  readonly seconds: number;
}

/**
 * Puts the dev client built from the checkout's native code on the simulator, as
 * `mobile:install` does (its cache, else a build); a no-op when the installed one matches. It
 * runs in its own process group, so a stopped run takes a build down with it.
 */
const ensureClient = (udid: string, log: string) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const output = NodeFS.openSync(log, "w");
      const child = NodeChildProcess.spawn(
        process.execPath,
        [NodePath.join(REPO_ROOT, "scripts/mobile-native-client.ts"), "ensure", "ios", udid],
        { cwd: REPO_ROOT, stdio: ["ignore", "pipe", output], detached: true },
      );
      NodeFS.closeSync(output);
      return child;
    }),
    (child) =>
      Effect.callback<ClientResult, ClientInstallError>((resume) => {
        let stdout = "";
        child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
          stdout += chunk;
        });
        child.once("close", (code) => {
          const result = stdout.trim().split("\n").at(-1);
          resume(
            code === 0 && result
              ? Effect.succeed(JSON.parse(result) as ClientResult)
              : Effect.fail(
                  new ClientInstallError({
                    message: `Installing the dev client failed; see ${log}.`,
                  }),
                ),
          );
        });
      }),
    (child) => Effect.sync(() => stopGroup(child)),
  );

const shotName = (state: ScreenState) => `${state.screen}--${state.state}`;

interface Capture {
  readonly png?: string;
  readonly second?: string;
  readonly raw?: RawSnapshotData;
  readonly error?: string;
}

/** Resets the app, loads this side's JavaScript from Metro and pairs it with the server. */
async function launch(input: {
  readonly device: Device;
  readonly udid: string;
  readonly metroPort: number;
  readonly pairingUrl: string;
  readonly context: ScreenContext;
}) {
  const { device, context } = input;
  await device.attempt(["close", APP_ID]);
  // Saved connections live in the keychain, which simctl resets only for the whole simulator.
  await device.run(["settings", "clear-app-state", APP_ID]);
  await device.run(["settings", "reset-keychain", "clear"]);
  prepareApp(input.udid);
  const bundle = encodeURIComponent(`http://127.0.0.1:${input.metroPort}`);
  await context.openLink(`t3code-dev://expo-development-client/?url=${bundle}&disableOnboarding=1`);
  // The first load builds the whole bundle; an unpaired app opens on its Add environment screen.
  await waitFor(device, /^Add environment$/, 300_000);
  await context.openLink(
    `t3code-dev://connections/new?pairingUrl=${encodeURIComponent(input.pairingUrl)}&autoConnect=1`,
  );
  await waitFor(device, /^Firstmate(, .+)?$/, 60_000);
  await toBase(context);
}

async function captureSide(input: {
  readonly side: Side;
  readonly device: Device;
  readonly context: ScreenContext;
  readonly states: ReadonlyArray<ScreenState>;
  readonly themes: ReadonlyArray<Theme>;
  readonly out: string;
  readonly log: (line: string) => void;
  readonly signal: AbortSignal;
}) {
  const captures = new Map<string, Capture>();
  const { device, context } = input;
  for (const theme of input.themes) {
    await device.run(["settings", "appearance", theme]);
    await pause(1_500);
    await toBase(context);
    for (const state of input.states) {
      const key = `${theme}/${shotName(state)}`;
      const dir = NodePath.join(input.out, "shots", theme);
      const rawDir = NodePath.join(input.out, "raw", input.side, theme);
      NodeFS.mkdirSync(dir, { recursive: true });
      NodeFS.mkdirSync(rawDir, { recursive: true });
      const png = NodePath.join(dir, `${shotName(state)}.${input.side}.png`);
      const second = NodePath.join(rawDir, `${shotName(state)}.second.png`);
      const shoot = (path: string) =>
        device.run([
          "screenshot",
          path,
          "--pixel-density",
          String(PIXEL_DENSITY),
          "--normalize-status-bar",
        ]);
      try {
        input.log(`  ${input.side} ${theme} ${state.screen}/${state.state}`);
        await state.go(context);
        await device.attempt(["wait", "stable", "700", "10000"]);
        await shoot(png);
        await pause(1_200);
        await shoot(second);
        const { json, data } = await device.rawSnapshot();
        NodeFS.writeFileSync(NodePath.join(rawDir, `${shotName(state)}.raw.json`), json);
        captures.set(key, { png, second, raw: data });
        await state.leave(context);
      } catch (error) {
        if (input.signal.aborted) throw error;
        const message = (error as Error).message;
        input.log(`    failed: ${message}`);
        captures.set(key, { ...captures.get(key), error: message });
        await device.attempt(["back"]);
        await toBase(context).catch(async () => {
          await device.run(["open", APP_ID, "--relaunch"]);
          await toBase(context);
        });
      }
    }
  }
  return captures;
}

const findingKey = (finding: AuditFinding) =>
  `${finding.kind}|${withoutTimes(finding.label ?? "")}`;

function compare(input: {
  readonly out: string;
  readonly states: ReadonlyArray<ScreenState>;
  readonly themes: ReadonlyArray<Theme>;
  readonly before: ReadonlyMap<string, Capture>;
  readonly after: ReadonlyMap<string, Capture>;
}) {
  const rows: ShotRow[] = [];
  const audit: AuditRow[] = [];
  for (const theme of input.themes) {
    for (const state of input.states) {
      const key = `${theme}/${shotName(state)}`;
      const before = input.before.get(key) ?? {};
      const after = input.after.get(key) ?? {};
      const beforeFindings = before.raw ? layoutFindings(before.raw) : [];
      const afterFindings = after.raw ? layoutFindings(after.raw) : [];
      const remaining = beforeFindings.map(findingKey);
      for (const finding of afterFindings) {
        const index = remaining.indexOf(findingKey(finding));
        if (index !== -1) remaining.splice(index, 1);
        audit.push({
          screen: state.screen,
          state: state.state,
          theme,
          kind: finding.kind,
          rect: finding.rect,
          label: finding.label,
          detail: typeof finding.detail === "string" ? finding.detail : "",
          new_vs_main: index === -1 && before.raw !== undefined,
        });
      }
      const error = [
        before.error && `before: ${before.error}`,
        after.error && `after: ${after.error}`,
      ]
        .filter(Boolean)
        .join("; ");
      if (!before.png || !after.png || !before.raw || !after.raw) {
        rows.push({
          screen: state.screen,
          state: state.state,
          theme,
          title: state.title,
          ...(before.png ? { beforePng: NodePath.relative(input.out, before.png) } : {}),
          ...(after.png ? { afterPng: NodePath.relative(input.out, after.png) } : {}),
          changedPixels: -1,
          boxes: [],
          masks: [],
          width: 1206,
          height: 2622,
          error: error || "not captured",
        });
        continue;
      }
      const read = (path: string) => NodeFS.readFileSync(path);
      const statusBar: Box = {
        x: 0,
        y: 0,
        width: Math.round((after.raw.nodes[0]?.rect?.width ?? 0) * PIXEL_DENSITY),
        height: STATUS_BAR_POINTS * PIXEL_DENSITY,
      };
      const masks: Box[] = [
        statusBar,
        ...movingRegions(read(before.png), read(before.second!)),
        ...movingRegions(read(after.png), read(after.second!)),
        ...timeMasks(before.raw, after.raw, PIXEL_DENSITY),
      ];
      const diff = diffPngs({ before: read(before.png), after: read(after.png), masks });
      rows.push({
        screen: state.screen,
        state: state.state,
        theme,
        title: state.title,
        beforePng: NodePath.relative(input.out, before.png),
        afterPng: NodePath.relative(input.out, after.png),
        changedPixels: diff.changedPixels,
        boxes: diff.boxes,
        masks,
        width: diff.width,
        height: diff.height,
        ...(error ? { error } : {}),
      });
    }
  }
  return { rows, audit };
}

export const runScreens = Effect.fn("mobileScreens.run")(function* (input: RunInput) {
  const log = (line: string) => console.log(line);
  const out = NodePath.resolve(input.out);
  NodeFS.mkdirSync(NodePath.join(out, "logs"), { recursive: true });
  if (restore(REPO_ROOT)) log("Restored the checkout from a run that did not finish.");
  const sides: ReadonlyArray<{ readonly side: Side; readonly ref: string | undefined }> = [
    { side: "before", ref: resolveCommit(REPO_ROOT, input.before) },
    { side: "after", ref: input.after ? resolveCommit(REPO_ROOT, input.after) : undefined },
  ];
  const states = input.only.length
    ? SCREENS.filter((state) => input.only.includes(`${state.screen}/${state.state}`))
    : SCREENS;
  if (states.length === 0) throw new Error(`No screen matches ${input.only.join(", ")}.`);
  const udid = input.udid ?? bootedIphone17();
  const notes: string[] = [];
  const fingerprints: Partial<Record<Side, string>> = {};

  // Swapped files go back even when the run is interrupted or fails, and then, unless it was
  // stopped, the checkout's own dev client; the next run's sides install theirs anyway.
  yield* Effect.addFinalizer((exit) =>
    Effect.sync(() => restore(REPO_ROOT)).pipe(
      Effect.andThen(
        Exit.hasInterrupts(exit)
          ? Effect.void
          : ensureClient(udid, NodePath.join(out, "logs", "native-checkout.log")).pipe(
              Effect.catch((error) =>
                Effect.sync(() =>
                  log(`Could not put the checkout's dev client back: ${error.message}`),
                ),
              ),
            ),
      ),
    ),
  );

  // Each side gets its own fresh server: the before side's visits would otherwise change what
  // the after side shows. The server starts before the swap, so it runs this checkout's code.
  const runSide = Effect.fn("mobileScreens.side")(function* (side: Side, ref: string | undefined) {
    restore(REPO_ROOT);
    log(`${side}: seeding the made-up server…`);
    const server: ScreensServer = yield* startScreensServer({
      home: NodePath.resolve(input.home),
      port: yield* Effect.promise(freePort),
      log: (line) => log(`  ${line}`),
    });
    const pairingUrl = yield* server.pairingUrl;
    const threadIds: Record<string, string> = {
      firstmate: server.threads.firstmate,
      bosun: server.threads.bosun,
      ...server.threads.workers,
    };
    if (ref) {
      const swap = swapTo(REPO_ROOT, ref);
      log(`${side}: ${ref.slice(0, 10)}, ${swap.paths.length} files swapped in`);
      if (swap.dependencies.length > 0) {
        const note = `${side} (${ref.slice(0, 10)}) has its own dependencies, but runs on the checkout's node_modules: ${swap.dependencies.join(", ")}`;
        notes.push(note);
        log(`  warning: ${note}`);
      }
    } else {
      log(`${side}: the checkout as it is`);
    }
    const client = yield* ensureClient(udid, NodePath.join(out, "logs", `native-${side}.log`));
    fingerprints[side] = client.fingerprint;
    log(
      client.installed
        ? `  installed the dev client for its native code (${client.source}, ${client.seconds}s)`
        : "  the installed dev client matches its native code",
    );
    const metroPort = yield* Effect.promise(freePort);
    yield* Effect.acquireRelease(
      Effect.sync(() => startMetro(metroPort, NodePath.join(out, "logs", `metro-${side}.log`))),
      (child) => Effect.sync(() => stopGroup(child)),
    );
    yield* Effect.promise(() => waitForMetro(metroPort));
    // Interrupting the run aborts the device call in flight, so a stop reaches the cleanup.
    return yield* Effect.promise(async (signal) => {
      const device = makeDevice({
        command: input.agentDevice,
        targetArgs: input.targetArgs,
        signal,
      });
      const context: ScreenContext = {
        device,
        log,
        openLink: async (url) => {
          await device.run(["open", APP_ID, url]);
        },
        threadLink: (key) =>
          `t3code-dev://threads/${server.environmentId}/${threadIds[key] ?? key}`,
      };
      await launch({ device, udid, metroPort, pairingUrl, context }).catch(async (error) => {
        if (signal.aborted) throw error;
        const screen = NodePath.join(out, "logs", `launch-${side}.png`);
        await device.attempt(["screenshot", screen]);
        throw new Error(`${side} did not start: ${(error as Error).message} Its screen: ${screen}`);
      });
      const captured = await captureSide({
        side,
        device,
        context,
        states,
        themes: input.themes,
        out,
        log,
        signal,
      });
      await device.attempt(["close", APP_ID]);
      return captured;
    });
  }, Effect.scoped);

  const captures: Partial<Record<Side, ReadonlyMap<string, Capture>>> = {};
  for (const { side, ref } of sides) {
    captures[side] = yield* runSide(side, ref);
    restore(REPO_ROOT);
  }
  if (fingerprints.before !== fingerprints.after) {
    notes.push(
      "The sides differ in native code, so each ran on a dev client built from its own; changes may come from either.",
    );
  }

  const { rows, audit } = compare({
    out,
    states,
    themes: input.themes,
    before: captures.before!,
    after: captures.after!,
  });
  writeOutputs({
    out,
    before: input.before,
    after: input.after ?? "the checkout",
    rows,
    audit,
    pixelDensity: PIXEL_DENSITY,
    notes,
  });
  const changed = rows.filter((row) => row.changedPixels > 0);
  const failed = rows.filter((row) => row.changedPixels < 0);
  log(
    `${changed.length} of ${rows.length} pictures changed, ${failed.length} not captured, ${audit.filter((row) => row.new_vs_main).length} new layout findings.`,
  );
  log(`Review: ${NodePath.join(out, "review.html")}`);
  return failed.length === 0;
});
