// oxlint-disable effecttsgo/global-date -- plain data shared with the stand-in CLI, which has no Effect runtime.
/**
 * The made-up data every phone check shares, shaped like a real fleet: three Claude accounts,
 * Codex and Grok limits, four two-line workers, twelve in every status, a long thread, a held
 * turn after a new session, a queued message, context near where Claude compacts. Nothing here is
 * real.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The model every agent thread uses; Opus has a fixed 1M window in the server's catalog. */
export const AGENT_MODEL = "claude-opus-5-5";
export const CONTEXT_WINDOW = 1_000_000;
/**
 * The window and compact point the stand-in Claude reports, as Claude Code 2.1.336 reports them
 * for the 1M models (December 2026): a 400K auto-compact window, compacting 33K short of it.
 */
export const AUTO_COMPACT_WINDOW = 400_000;
export const AUTO_COMPACT_AT = 367_000;
/**
 * Tokens the last Firstmate turn reports: 80% of the window, short of the compact point and of a
 * pinned agent's new-session point 30K before it.
 */
export const FIRSTMATE_CONTEXT_TOKENS = 320_000;
/** Tokens the held Bosun turn reports since its new session. */
export const BOSUN_CONTEXT_TOKENS = 46_000;

export interface ClaudeAccount {
  /** Provider instance id; the first is the driver's default, so it is account 1. */
  readonly instanceId: string;
  readonly email: string;
  readonly weekly: number;
  readonly fable: number;
  readonly session: number;
  /** Percent of the monthly extra-usage limit spent; absent with extra usage off. */
  readonly extraUsage?: number;
  readonly weeklyResetsIn: number;
  readonly sessionResetsIn: number;
}

export const CLAUDE_ACCOUNTS: ReadonlyArray<ClaudeAccount> = [
  {
    instanceId: "claudeAgent",
    email: "first.account@example.com",
    weekly: 63,
    fable: 81,
    session: 42,
    extraUsage: 30,
    weeklyResetsIn: 2 * DAY + 4 * HOUR,
    sessionResetsIn: 2 * HOUR + 10 * MINUTE,
  },
  {
    instanceId: "claudeSecond",
    email: "second.account@example.com",
    weekly: 38,
    fable: 55,
    session: 91,
    weeklyResetsIn: 4 * DAY + 9 * HOUR,
    sessionResetsIn: 35 * MINUTE,
  },
  {
    instanceId: "claudeThird",
    email: "third.account@example.com",
    weekly: 12,
    fable: 7,
    session: 3,
    weeklyResetsIn: 6 * DAY + 1 * HOUR,
    sessionResetsIn: 4 * HOUR + 40 * MINUTE,
  },
];

/** The account the agents run on: the second, so the model button carries the "2" badge. */
export const AGENT_INSTANCE = "claudeSecond";

export const CODEX_LIMITS = {
  email: "codex.account@example.com",
  plan: "pro",
  session: { usedPercent: 27, resetsIn: 3 * HOUR + 20 * MINUTE, windowMins: 300 },
  weekly: { usedPercent: 71, resetsIn: 3 * DAY + 6 * HOUR, windowMins: 7 * 24 * 60 },
  /** Banked resets, so Usage shows its reset badge on both Codex limits. */
  resetCredits: 2,
} as const;

export const GROK_LIMITS = {
  email: "grok.account@example.com",
  usedPercent: 46,
  periodStartedAgo: 3 * DAY,
  periodEndsIn: 4 * DAY,
} as const;

/**
 * Antigravity meters Gemini apart from Claude and GPT models, so Usage lists both allowances; the
 * Claude and GPT one is untouched, which Antigravity reports with no reset time.
 */
export const ANTIGRAVITY_LIMITS = [
  {
    name: "Gemini Models",
    weekly: { remaining: 0.58, resetsIn: 4 * DAY + 2 * HOUR },
    session: { remaining: 0.81, resetsIn: 2 * HOUR + 10 * MINUTE },
  },
  {
    name: "Claude and GPT models",
    weekly: { remaining: 1, resetsIn: null },
    session: { remaining: 1, resetsIn: null },
  },
] as const;

/** `agy usage --json`'s answer, as Antigravity prints it. */
export function antigravityUsageResponse() {
  const bucket = (
    group: string,
    window: "weekly" | "5h",
    limit: { readonly remaining: number; readonly resetsIn: number | null },
  ) => ({
    id: `${group}-${window}`,
    window,
    remaining_fraction: limit.remaining,
    // An untouched allowance reports the Unix epoch.
    reset_time: new Date(limit.resetsIn === null ? 0 : resetsAt(limit.resetsIn)).toISOString(),
  });
  return {
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: ANTIGRAVITY_LIMITS.map((group, index) => ({
          name: group.name,
          buckets: [
            bucket(`group${index}`, "weekly", group.weekly),
            bucket(`group${index}`, "5h", group.session),
          ],
        })),
      },
    },
  };
}

/**
 * Reset times count from the moment a limit is read, plus half a minute: Usage reads limits as it
 * opens, so its pictures show the same whole minutes in every run.
 */
export const resetsAt = (offset: number) => Date.now() + offset + 30_000;

/** Claude's `get_usage` answer for one account, as the CLI returns it (percentages 0-100). */
export function claudeUsageResponse(account: ClaudeAccount) {
  const at = (offset: number) => new Date(resetsAt(offset)).toISOString();
  return {
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: account.session, resets_at: at(account.sessionResetsIn) },
      seven_day: { utilization: account.weekly, resets_at: at(account.weeklyResetsIn) },
      model_scoped: [
        {
          display_name: "Fable",
          utilization: account.fable,
          resets_at: at(account.weeklyResetsIn),
        },
      ],
      extra_usage: {
        is_enabled: account.extraUsage !== undefined,
        monthly_limit: account.extraUsage === undefined ? null : 10_000,
        used_credits: account.extraUsage === undefined ? null : account.extraUsage * 100,
        utilization: account.extraUsage ?? null,
      },
    },
  };
}

export const AGENTS = {
  firstmate: { project: "fleet-deck", agentName: "Firstmate", orderKey: "a0" },
  bosun: { project: "harbor-watch", agentName: "Bosun", orderKey: "a1" },
} as const;

/** Workers' projects carry no agent name, so their cards show their own titles. */
export const WORKER_PROJECTS = ["tide-tables", "lantern-api"] as const;

/**
 * How a worker reaches its status. `label` is the coordinator's word on its card; the rest come
 * from real runs: `held` stays working, `approval` waits on the user, `question` ends its
 * turn with a question in the chat, `failed` fails, `done` finishes after a visit (an unread finish), `woke` passed a snooze's wake time.
 */
export type WorkerState =
  | { readonly kind: "label"; readonly label: string }
  | { readonly kind: "held" }
  | { readonly kind: "approval" }
  | { readonly kind: "question" }
  | { readonly kind: "failed" }
  | { readonly kind: "done" }
  | { readonly kind: "woke" }
  | { readonly kind: "idle" };

export interface Worker {
  readonly key: string;
  readonly title: string;
  readonly project: (typeof WORKER_PROJECTS)[number];
  readonly state: WorkerState;
}

const label = (text: string): WorkerState => ({ kind: "label", label: text });

/** Firstmate's crew: four two-line titles, one in each colour the mini-map draws. */
export const FIRSTMATE_WORKERS: ReadonlyArray<Worker> = [
  {
    key: "fm-1",
    title: "Reply box keeps its six buttons when the account badge and the mic both show",
    project: "tide-tables",
    state: label("Testing"),
  },
  {
    key: "fm-2",
    title: "Usage limits list every Claude account with its weekly and Fable bars side by side",
    project: "lantern-api",
    state: label("Waiting for captain"),
  },
  {
    key: "fm-3",
    title: "Workers sheet fits four two-line titles without cutting off the last status line",
    project: "tide-tables",
    state: label("Queued"),
  },
  {
    key: "fm-4",
    title: "Context sheet opens tall enough to show the whole window and the new-session button",
    project: "lantern-api",
    state: { kind: "done" },
  },
];

/** Bosun's crew: twelve workers covering every status a worker row can show. */
export const BOSUN_WORKERS: ReadonlyArray<Worker> = [
  {
    key: "bo-1",
    title: "Nightly screen check compares main with the branch on the same dev client",
    project: "lantern-api",
    state: { kind: "held" },
  },
  {
    key: "bo-2",
    title: "Tide table import asks before it rewrites the harbour's saved moorings",
    project: "tide-tables",
    state: { kind: "approval" },
  },
  {
    key: "bo-3",
    title: "Lantern API needs to know which region the new forecast endpoint serves",
    project: "lantern-api",
    state: { kind: "question" },
  },
  {
    key: "bo-4",
    title: "Forecast cache warms itself before the morning rush of tide lookups starts",
    project: "tide-tables",
    state: { kind: "failed" },
  },
  {
    key: "bo-5",
    title: "Harbour map draws every buoy once, without the doubled outline on zoom",
    project: "lantern-api",
    state: { kind: "done" },
  },
  {
    key: "bo-6",
    title: "Mooring list scrolls to the newest boat when a booking lands from the web",
    project: "tide-tables",
    state: label("Testing"),
  },
  {
    key: "bo-7",
    title: "Storm warnings reach the phone even when the app has been closed for a day",
    project: "lantern-api",
    state: label("Waiting for captain"),
  },
  {
    key: "bo-8",
    title: "Booking page keeps the chosen berth when the harbour switches to winter hours",
    project: "tide-tables",
    state: label("Queued"),
  },
  {
    key: "bo-9",
    title: "Lantern API answers in under a second for the five busiest ports at peak time",
    project: "lantern-api",
    state: label("Waiting"),
  },
  {
    key: "bo-10",
    title: "Tide chart labels stay readable in dark mode on the smallest supported phone",
    project: "tide-tables",
    state: label("Failed"),
  },
  {
    key: "bo-11",
    title: "Weekly report mails the harbour master a summary of every late departure",
    project: "lantern-api",
    state: { kind: "woke" },
  },
  {
    key: "bo-12",
    title: "Ferry timetable shows the next three sailings above the fold on every screen",
    project: "tide-tables",
    state: { kind: "idle" },
  },
];

/** Captain's messages for Firstmate's long thread; each gets a reply with work rows. */
export const FIRSTMATE_TALK: ReadonlyArray<string> = [
  "Morning. What landed overnight, and is anything waiting on me?",
  "Send the reply box overlap to a worker, with before and after pictures on the iPhone 17.",
  "How is the usage limits split going? I want the pace bar back on the Claude rows.",
  "Ask the tide-tables worker why the import wants to rewrite the moorings.",
  "Park the forecast cache task until the API answers in time.",
  "What does the nightly screen check flag today?",
  "Give the workers sheet four two-line titles in the test data and check it again.",
  "Summarise where each worker is, one line each.",
  "Queue the context sheet fix after the reply box lands.",
  "Anything else I should look at before lunch?",
];

/** Bosun's earlier talk before its new session. */
export const BOSUN_TALK: ReadonlyArray<string> = [
  "Check the harbour watch for anything stuck overnight.",
  "Start the nightly screen check against main and report what moved.",
];

/** Queued behind Bosun's running turn, the one its new session started. */
export const BOSUN_QUEUED_MESSAGE =
  "When that finishes, send me the three screens that changed most, light and dark.";

/** Replay recordings (devReplay "models") the workers' replies come from. */
export const REPLAY_MODELS = {
  reply: "multi-turn",
  approval: "approval",
  question: "question",
} as const;

export const WORKER_PROMPT = "Pick this up and report back with what changed.";
/** The stand-in Claude keeps a turn with this prompt running until it is interrupted. */
export const WORKER_HOLD_PROMPT = "Run the nightly screen check and keep me posted.";
/** The stand-in Claude fails a turn with this prompt. */
export const WORKER_FAIL_PROMPT = "Warm the forecast cache and run its test.";

/** FirstMate's model routing table: one model, two, three rules to a model, a note, a held rule. */
export const ROUTING_RULES = [
  {
    work: "Everyday work",
    models: [
      { model: "claude-opus-5-5", app: "Claude Code" },
      { model: "gemini-4-neon", app: "Antigravity" },
    ],
    when: "Anything the rules below do not name.",
    why: { text: "Split the everyday work so neither plan runs dry.", quoted: true },
    since: "2026-11-30",
  },
  {
    work: "Long investigations",
    models: [{ model: "claude-opus-5-5", app: "Claude Code", effort: "high" }],
    note: "over 30 minutes",
    when: "A question that needs a lot of reading before anybody can answer it.",
    why: { text: "It kept the whole thread in mind in our test of 12 November." },
    since: "2026-11-12",
  },
  {
    work: "Short visual pages",
    models: [{ model: "gemini-4-neon", app: "Antigravity" }],
    when: "One page with more pictures than words.",
    since: "2026-12-02",
  },
  {
    work: "Research on the web",
    models: [{ model: "gpt-6.3-astra", app: "Codex" }],
    when: "Finding and comparing sources.",
    since: "2026-11-21",
  },
  {
    work: "Design takes",
    models: [
      { model: "claude-opus-5-5", app: "Claude Code", effort: "high" },
      { model: "gpt-6.3-astra", app: "Codex", effort: "high" },
    ],
    note: "one take from each",
    when: "Several versions of one screen to choose from.",
    why: { text: "I want to see two different hands before I pick.", quoted: true },
    since: "2026-12-05",
  },
  {
    work: "A model that costs extra",
    models: [{ model: "gpt-6.3-sol", app: "Codex", effort: "xhigh" }],
    needsYes: true,
    when: "Only the hardest bugs, after another model has tried.",
    why: { text: "Ask me first. It eats a week of the plan in a day.", quoted: true },
    since: "2026-12-08",
  },
  {
    work: "Small chores",
    models: [{ model: "claude-sonnet-5-5", app: "Claude Code", effort: "low" }],
    when: "Renames, version bumps and typos.",
    since: "2026-11-18",
  },
];
