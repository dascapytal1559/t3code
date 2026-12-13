// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date, effecttsgo/extends-native-error -- host-side device automation: steps with their own deadlines.
/**
 * The fixed list of screens and states the screen check pictures, in order. Each starts from the
 * base state, Firstmate's thread at rest at the bottom (the app opens there with no home set),
 * and returns to it. The list began with every screen a reported phone regression touched
 * (P1-P10 in the iOS regression report); add a state when a new kind of screen ships.
 */
import type { RawSnapshotNode } from "../mobile-audit/diff.ts";
import type { Device } from "./device.ts";
import { GROK_LIMITS } from "./fixture.ts";

export interface ScreenContext {
  readonly device: Device;
  readonly openLink: (url: string) => Promise<void>;
  /** The app's deep link to a seeded thread, by fixture key ("firstmate", "bosun", "bo-2"). */
  readonly threadLink: (key: string) => string;
  readonly log: (line: string) => void;
}

export interface ScreenState {
  readonly screen: string;
  readonly state: string;
  readonly title: string;
  /** Report regressions this state would show, for the README's coverage table. */
  readonly covers: ReadonlyArray<string>;
  readonly go: (context: ScreenContext) => Promise<void>;
  readonly leave: (context: ScreenContext) => Promise<void>;
}

export class ScreenStepError extends Error {}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The hittable element whose label matches, from a fresh snapshot; waits up to `timeoutMs`. */
export async function findNode(
  device: Device,
  label: RegExp,
  options: { readonly timeoutMs?: number; readonly kind?: RegExp } = {},
): Promise<RawSnapshotNode> {
  const deadline = Date.now() + (options.timeoutMs ?? 15_000);
  for (;;) {
    const { data } = await device.rawSnapshot();
    const match = data.nodes.find(
      (node) =>
        node.hittable === true &&
        node.ref !== undefined &&
        label.test(node.label ?? "") &&
        (options.kind === undefined || options.kind.test(node.kind ?? "")),
    );
    if (match) return match;
    if (Date.now() > deadline) throw new ScreenStepError(`Nothing labelled ${label} on screen.`);
    await pause(500);
  }
}

const ref = (node: RawSnapshotNode) => `@${node.ref!.replace(/^@/, "")}`;

/**
 * Presses the element from a fresh snapshot. agent-device refuses an element that the last
 * transition is still moving or covering, so a refusal waits for the screen to settle and looks
 * again.
 */
async function press(
  device: Device,
  label: RegExp,
  options: { readonly kind?: RegExp } | undefined,
  command: (node: RawSnapshotNode) => ReadonlyArray<string>,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      await device.run(command(await findNode(device, label, options)));
      return;
    } catch (error) {
      if (attempt === 3 || !/resting position|is covered by/.test((error as Error).message))
        throw error;
      await settle(device);
    }
  }
}

export const tap = (device: Device, label: RegExp, options?: { readonly kind?: RegExp }) =>
  press(device, label, options, (node) => ["press", ref(node)]);

export const longTap = (device: Device, label: RegExp, options?: { readonly kind?: RegExp }) =>
  press(device, label, options, (node) => ["longpress", ref(node), "900"]);

/**
 * Long-presses a text's first line, a third of the way in: its centre can fall between two
 * lines, and each run would then select a different word.
 */
const longTapFirstLine = (device: Device, label: RegExp) =>
  press(device, label, undefined, (node) => [
    "longpress",
    String(Math.round(node.rect!.x + node.rect!.width / 3)),
    String(Math.round(node.rect!.y + 12)),
    "900",
  ]);

/** Waits for the screen to stop changing, so both shots of a state see the same frame. */
export async function settle(device: Device) {
  await device.attempt(["wait", "stable", "700", "10000"]);
}

export async function waitFor(device: Device, label: RegExp, timeoutMs = 15_000) {
  await findNode(device, label, { timeoutMs });
}

export async function waitGone(device: Device, label: RegExp, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await device.rawSnapshot();
    if (!data.nodes.some((node) => node.hittable === true && label.test(node.label ?? ""))) return;
    await pause(400);
  }
  throw new ScreenStepError(`${label} stayed on screen.`);
}

const SEAT = /^(button|tab|other)$/;
const FIRSTMATE_SEAT = /^Firstmate(, .+)?$/;
const BOSUN_SEAT = /^Bosun(, .+)?$/;

/** The base state: Firstmate's thread, scrolled to its newest message. */
export async function toBase(context: ScreenContext) {
  await tap(context.device, FIRSTMATE_SEAT, { kind: SEAT });
  await waitFor(context.device, /^Context window /);
  await settle(context.device);
}

async function openLimits(context: ScreenContext) {
  await tap(context.device, /^Usage$/, { kind: SEAT });
  // Grok's limits load last, and their labels change with the layout; the figure does not. Its
  // card may sit below the screen, so look down the page, then go back to the top.
  const grok = new RegExp(`\\b${100 - GROK_LIMITS.usedPercent}% left\\b`);
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      await waitFor(context.device, grok, 3_000);
      break;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await context.device.attempt(["scroll", "down", "0.5", "--settle"]);
    }
  }
  await context.device.run(["scroll", "top", "--settle"]);
}

async function leaveAccount(context: ScreenContext) {
  await tap(context.device, /^Back$/);
  await waitGone(context.device, /^Reveal account email$/);
  await toBase(context);
}

const openModelRouting = async (context: ScreenContext) => {
  await context.openLink("t3code-dev://settings/model-routing");
  await waitFor(context.device, /^Everyday work, /);
};

async function leaveModelRouting(context: ScreenContext) {
  await tap(context.device, /^Back$/);
  await waitGone(context.device, /^Everyday work, /);
  await toBase(context);
}

const closeSheet = (label: RegExp) => async (context: ScreenContext) => {
  await tap(context.device, label);
  await waitGone(context.device, label);
  await toBase(context);
};

/** Closes a menu by tapping beside it, at a point (in points) clear of every control. */
const tapAway = (x: number, y: number, menuItem: RegExp) => async (context: ScreenContext) => {
  await context.device.attempt(["press", String(x), String(y)]);
  await waitGone(context.device, menuItem);
  await toBase(context);
};

const openModelPicker = async (context: ScreenContext) => {
  await tap(context.device, /^Model and reasoning settings\b/);
  await waitFor(context.device, /^Done$/);
};

const openWorkers = (seat: RegExp) => async (context: ScreenContext) => {
  await tap(context.device, seat, { kind: SEAT });
  await tap(context.device, /^Workers: \d+ working/);
  await waitFor(context.device, /^Close workers$/);
};

export const SCREENS: ReadonlyArray<ScreenState> = [
  {
    screen: "agent-thread",
    state: "at-rest",
    title: "Firstmate's long thread, reply box at rest",
    covers: ["P5 mini-map", "P8 reply box buttons", "P11 context ring"],
    go: async () => {},
    leave: async () => {},
  },
  {
    screen: "workers",
    state: "four-two-line",
    title: "Firstmate's workers drop-down: four two-line titles",
    covers: ["P1 worker rows", "P2 row status text", "P6 last status line"],
    go: openWorkers(FIRSTMATE_SEAT),
    leave: closeSheet(/^Close workers$/),
  },
  {
    screen: "agent-thread",
    state: "working-new-session-queued",
    title: "Bosun at work after a new session, one message queued",
    covers: ["P3 new-session note under the timer", "P9 queued pill", "P8 box while working"],
    go: async (context) => {
      await tap(context.device, BOSUN_SEAT, { kind: SEAT });
      await waitFor(context.device, /^Open queue, 1 message$/);
    },
    leave: toBase,
  },
  {
    screen: "workers",
    state: "twelve-every-status",
    title: "Bosun's workers drop-down: twelve workers in every status",
    covers: ["P1 worker rows", "P6 height cap and scrolling"],
    go: openWorkers(BOSUN_SEAT),
    leave: closeSheet(/^Close workers$/),
  },
  {
    screen: "queue",
    state: "one-queued",
    title: "Bosun's queue sheet",
    covers: ["P9 queued message"],
    go: async (context) => {
      await tap(context.device, BOSUN_SEAT, { kind: SEAT });
      await tap(context.device, /^Open queue, 1 message$/);
      await waitFor(context.device, /^Close$/);
    },
    leave: closeSheet(/^Close$/),
  },
  {
    screen: "context",
    state: "near-full",
    title: "Context sheet at 80% of Claude's window, short of its compact point",
    covers: ["P10 sheet height", "P11 window and auto-compact numbers"],
    go: async (context) => {
      await tap(context.device, /^Context window /);
      await waitFor(context.device, /^Close$/);
    },
    leave: closeSheet(/^Close$/),
  },
  {
    screen: "model-picker",
    state: "current-model",
    title: "Firstmate's model picker, open at the model in use",
    covers: ["Options, one open section, row heights"],
    go: openModelPicker,
    leave: closeSheet(/^Done$/),
  },
  {
    screen: "model-picker",
    state: "another-section",
    title: "Firstmate's model picker after opening Replay's models",
    covers: ["Opening a section closes the other"],
    go: async (context) => {
      await openModelPicker(context);
      await tap(context.device, /^Replay \(dev\), \d+ models$/);
    },
    leave: closeSheet(/^Done$/),
  },
  {
    screen: "usage",
    state: "limits",
    title: "Usage limits: three Claude accounts, Codex and Grok",
    covers: ["P7 Claude rows, and the Codex and Grok cards under them"],
    go: openLimits,
    leave: toBase,
  },
  {
    screen: "usage",
    state: "limits-end",
    title: "Usage limits scrolled to the end: Antigravity's two allowances",
    covers: ["P7 a provider's allowances metered apart, as rows of one card"],
    go: async (context) => {
      await openLimits(context);
      await context.device.run(["scroll", "bottom", "--settle"]);
    },
    leave: toBase,
  },
  {
    screen: "usage",
    state: "account-extra-usage",
    title: "A Claude account's details, with extra usage on",
    covers: ["The account's monthly extra-usage spend"],
    go: async (context) => {
      await openLimits(context);
      await tap(context.device, /^Account 1, Weekly: /);
      await waitFor(context.device, /^Reveal account email$/);
    },
    leave: leaveAccount,
  },
  {
    screen: "usage",
    state: "account",
    title: "A Claude account's details, with extra usage off",
    covers: ["No spend without extra usage"],
    go: async (context) => {
      await openLimits(context);
      await tap(context.device, /^Account 2, Weekly: /);
      await waitFor(context.device, /^Reveal account email$/);
    },
    leave: leaveAccount,
  },
  {
    screen: "model-routing",
    state: "map",
    title: "Model routing: each kind of work joined to its models",
    covers: ["Lines meet their rows and models, and no line crosses a name"],
    go: openModelRouting,
    leave: leaveModelRouting,
  },
  {
    screen: "model-routing",
    state: "rule",
    title: "One kind of work in full: two models, a note and the reason",
    covers: ["The rule's sheet"],
    go: async (context) => {
      await openModelRouting(context);
      await tap(context.device, /^Design takes, /);
      await waitFor(context.device, /^Close$/);
    },
    leave: async (context) => {
      await tap(context.device, /^Close$/);
      await waitGone(context.device, /^Close$/);
      await leaveModelRouting(context);
    },
  },
  {
    screen: "seat-menu",
    state: "bosun",
    title: "Long-press menu on Bosun's seat",
    covers: ["P8 seats under the reply box"],
    go: async (context) => {
      await longTap(context.device, BOSUN_SEAT, { kind: SEAT });
      await waitFor(context.device, /^Unpin$/);
    },
    leave: tapAway(10, 120, /^Unpin$/),
  },
  {
    screen: "thread-menu",
    state: "firstmate",
    title: "Firstmate's More actions menu",
    covers: ["P5 header controls"],
    go: async (context) => {
      await tap(context.device, /^More actions$/);
      await waitFor(context.device, /^Files$/);
    },
    leave: tapAway(10, 400, /^Files$/),
  },
  {
    screen: "selection",
    state: "cite",
    title: "Selected reply text offers Cite",
    covers: ["P4 Cite in the selection menu"],
    go: async (context) => {
      await longTapFirstLine(context.device, /Everything else is moving on its own/);
      await waitFor(context.device, /^Cite$/);
    },
    leave: tapAway(200, 160, /^Cite$/),
  },
  {
    screen: "worker-thread",
    state: "approval",
    title: "A worker waiting for an approval",
    covers: ["P8 reply box on a worker"],
    go: async (context) => {
      await context.openLink(context.threadLink("bo-2"));
      await waitFor(context.device, /^Allow once$/, 20_000);
    },
    leave: toBase,
  },
];
