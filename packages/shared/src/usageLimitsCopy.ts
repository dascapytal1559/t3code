import type {
  ProviderConsumeResetCreditInput,
  ServerProviderResetCredits,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { mFallback, msg, plural, part, type Msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  collectExternalUsageLinks as collectExternalUsageLinksWith,
  cursorUsageWindowDetails as cursorUsageWindowDetailsBase,
  isModelScopedWindow,
  type LimitAccount,
  type LimitAccountRow,
  type LimitPace,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
  paceOf,
  providersWithLimits,
  remainingPercent,
  type ResetCreditChoice,
  resetCountdown,
  unshownFailedHubAccounts,
  usageLimitDisplayPercent,
} from "./usageLimits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const CURSOR_USAGE_WINDOW_COPY: Readonly<
  Record<string, { readonly label: string | Msg; readonly description: string }>
> = {
  totalPercentUsed: {
    label: msg({ context: "usage limit covering the whole plan" })`Overall`,
    description: msg("All usage on your plan this billing cycle."),
  },
  autoPercentUsed: {
    label: msg("Cursor Models"),
    description: msg("Grok, Composer, and Auto use this allowance."),
  },
  apiPercentUsed: {
    label: msg("Other Models"),
    description: msg("Usage allowance for third-party models such as Claude, GPT, and Gemini."),
  },
};

/** @public */
export function cursorUsageWindowDetails(id: string, pool: LimitPool, resolve: M = mFallback) {
  const details = cursorUsageWindowDetailsBase(id, pool);
  const copy = CURSOR_USAGE_WINDOW_COPY[id];
  if (!details || !copy) return details;
  return {
    ...details,
    label: details.label === null ? null : resolve(copy.label),
    description: details.description === undefined ? undefined : resolve(copy.description),
  };
}

/**
 * Fork: a limits table column's heading, short enough for a side column: "Fable" for a model's
 * share, "5h" for the session, Cursor's names for its allowances. Null when the card's title
 * already says it.
 */
export function limitColumnLabel(
  pool: LimitPool,
  window: LimitPoolWindow,
  resolve: M = mFallback,
): string | null {
  const cursor =
    pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, resolve) : undefined;
  if (cursor) return cursor.label;
  if (isModelScopedWindow(window)) return ownName(window);
  const hours = window.kind === "session" ? windowHours(window) : undefined;
  if (hours !== undefined) return resolve(msg`${{ hours }}h`);
  if (window.kind === "weekly") {
    return resolve(msg({ context: "heading of a usage limit that resets every week" })`Weekly`);
  }
  if (window.kind === "monthly") {
    return resolve(msg({ context: "heading of a usage limit that resets every month" })`Monthly`);
  }
  return ownName(window);
}

/** Fork: a column's name read aloud. "5h" reads poorly, so a session keeps its own name. */
export function limitSpokenColumnLabel(
  pool: LimitPool,
  window: LimitPoolWindow,
  resolve: M = mFallback,
): string {
  if (window.kind === "session") return ownName(window);
  return limitColumnLabel(pool, window, resolve) ?? ownName(window);
}

/**
 * Fork: a Limits row's account name: its number among the provider's accounts when it has one, else
 * its own name, the provider's when it has neither, or the email's initials.
 */
export function limitAccountLabel(
  account: LimitAccount,
  driverLabel: string,
  resolve: M = mFallback,
): string {
  if (account.accountNumber !== null)
    return resolve(msg`Account ${{ number: account.accountNumber }}`);
  if (account.displayName) return account.displayName;
  if (!account.email) return driverLabel;
  const [local = "", domain = ""] = account.email.split("@");
  return (
    `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() ||
    resolve(msg({ context: "fallback account name" })`Account`)
  );
}

/**
 * Fork: what a Limits row shows and says. A provider's only account goes unnamed; a row of an
 * allowance metered apart (Antigravity's Gemini models) is read with that allowance's name.
 */
export function limitRowLabels(
  pool: LimitPool,
  row: LimitAccountRow,
  driverLabel: string,
  resolve: M = mFallback,
): { readonly name: string | null; readonly spoken: string } {
  const account = limitAccountLabel(row.account, driverLabel, resolve);
  const name = pool.accounts.length > 1 ? account : null;
  if (!row.group) return { name, spoken: account };
  return { name, spoken: name ? `${name} ${row.group}` : row.group };
}

const PACE_COPY: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

/**
 * Fork: one account's reading of one limit, read aloud, as the share left or, with `showUsed`, the
 * share used. Only the row's lead limit reads its pace.
 */
export function limitCellSpokenLabel(
  {
    pool,
    column,
    name: account,
    window,
    lead,
    now,
    showUsed = false,
  }: {
    readonly pool: LimitPool;
    readonly column: LimitPoolWindow;
    /** The row's spoken name, from `limitRowLabels`. */
    readonly name: string;
    readonly window: ServerProviderUsageWindow;
    readonly lead: boolean;
    readonly now: number;
    readonly showUsed?: boolean;
  },
  resolve: M = mFallback,
): string {
  const label = limitSpokenColumnLabel(pool, column, resolve);
  const remaining = remainingPercent(window);
  const resetsIn = formatResetsIn(window, now, resolve);
  const paceOfWindow = lead ? paceOf(window, now) : null;
  const pace = paceOfWindow ? resolve(PACE_COPY[paceOfWindow]) : null;
  if (showUsed) {
    const used = usageLimitDisplayPercent(remaining, true);
    if (resetsIn && pace) {
      return resolve(
        msg`${{ account }}, ${{ window: label }}: ${{ used }}% used, ${{ pace }}, ${{ resetsIn }}`,
      );
    }
    if (resetsIn) {
      return resolve(msg`${{ account }}, ${{ window: label }}: ${{ used }}% used, ${{ resetsIn }}`);
    }
    if (pace) {
      return resolve(msg`${{ account }}, ${{ window: label }}: ${{ used }}% used, ${{ pace }}`);
    }
    return resolve(msg`${{ account }}, ${{ window: label }}: ${{ used }}% used`);
  }
  if (resetsIn && pace) {
    return resolve(
      msg`${{ account }}, ${{ window: label }}: ${{ remaining }}% left, ${{ pace }}, ${{ resetsIn }}`,
    );
  }
  if (resetsIn) {
    return resolve(
      msg`${{ account }}, ${{ window: label }}: ${{ remaining }}% left, ${{ resetsIn }}`,
    );
  }
  if (pace) {
    return resolve(msg`${{ account }}, ${{ window: label }}: ${{ remaining }}% left, ${{ pace }}`);
  }
  return resolve(msg`${{ account }}, ${{ window: label }}: ${{ remaining }}% left`);
}

/** A window's label without the allowance or limit it belongs to ("Weekly · Fable" is "Fable"). */
function ownName(window: LimitPoolWindow): string {
  return window.label.split(" · ").at(-1) ?? window.label;
}

function windowHours(window: LimitPoolWindow): number | undefined {
  for (const { account, window: shown } of window.members) {
    // A spent weekly clears its session's length on the member, so read what the account reported.
    const minutes = account.limits.windows.find(
      (reported) => reported.id === shown.id,
    )?.windowDurationMins;
    if (minutes) return Math.round(minutes / 60);
  }
  return undefined;
}

/** @public */
export function collectExternalUsageLinks(
  presentations: LimitPresentations,
  resolve: M = mFallback,
) {
  return collectExternalUsageLinksWith(presentations, (provider, environment) =>
    resolve(msg`${{ provider }} on ${{ environment }}`),
  );
}

/** @public */
export function limitsNotice(
  limits: ServerProviderUsageLimits,
  resolve: M = mFallback,
  showUsed = false,
): string | null {
  if (limits.needsUsageAccess) {
    return showUsed
      ? resolve(msg("Allow usage access to show this agent's quotas."))
      : resolve(msg("Allow usage access to show this agent's limits."));
  }
  if (limits.unavailable?.reason === "unsupported") {
    return (
      limits.unavailable.message ??
      (showUsed
        ? resolve(msg("This account has no subscription quotas."))
        : resolve(msg("This account has no subscription limits.")))
    );
  }
  if (limits.unavailable?.reason === "probeFailed") {
    return (
      limits.unavailable.message ??
      (showUsed ? resolve(msg("Could not read quotas.")) : resolve(msg("Could not read limits.")))
    );
  }
  if (limits.windows.length > 0) return null;
  return showUsed ? resolve(msg("No quotas reported.")) : resolve(msg("No limits reported."));
}

/** @public */
export function collectLimitNotices(
  presentations: LimitPresentations,
  resolve: M = mFallback,
  showUsed = false,
): readonly string[] {
  const label = (environmentLabel: string, subject: string) =>
    presentations.size > 1 ? `${environmentLabel} · ${subject}` : subject;
  const notices = new Set<string>();
  // A failed hub read needs no notice when another report already shows the account's row.
  const failedAccounts = unshownFailedHubAccounts(presentations);
  for (const presentation of presentations.values()) {
    const environmentLabel = presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      // A bare unsupported means the account has no limits; an external usage link shows its message.
      if (
        limits?.unavailable?.reason === "unsupported" &&
        (!limits.unavailable.message || limits.externalUsage)
      ) {
        continue;
      }
      const notice = limits ? limitsNotice(limits, resolve, showUsed) : null;
      const name = provider.displayName?.trim() || String(provider.driver);
      if (notice) notices.add(`${label(environmentLabel, name)}: ${notice}`);
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.error) {
        notices.add(`${label(environmentLabel, source.label)}: ${source.error}`);
      } else if (source.accounts.length === 0 && source.unreadProviders?.length) {
        notices.add(
          resolve(
            msg`${{ source: label(environmentLabel, source.label) }}: No Codex, Claude, or Grok accounts. Skipped ${{ providers: source.unreadProviders.join(", ") }}.`,
          ),
        );
      } else if (
        (source.kind === "http" ? (source.quotaAccounts?.length ?? 0) : source.accounts.length) ===
        0
      ) {
        notices.add(
          resolve(msg`${{ source: label(environmentLabel, source.label) }}: No accounts reported.`),
        );
      }
      for (const account of source.accounts) {
        const name = failedAccounts.get(account);
        if (name === undefined) continue;
        const notice = limitsNotice(account.usageLimits, resolve, showUsed);
        notices.add(`${label(environmentLabel, source.label)} · ${name}: ${notice}`);
      }
    }
  }
  return [...notices];
}

/** @public */
export function formatDuration(ms: number, resolve: M = mFallback): string {
  const remaining = Math.max(0, ms);
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  const minutes = Math.floor((remaining % HOUR) / MINUTE);
  if (days > 0) return resolve(msg`${{ days }}d ${{ hours }}h`);
  if (hours > 0) return resolve(msg`${{ hours }}h ${{ minutes }}m`);
  // Time still left under a minute counts as a minute, so a countdown never reads "0m" early.
  return resolve(msg`${{ minutes: remaining > 0 ? Math.max(1, minutes) : 0 }}m`);
}

/** @public */
export function resetCreditChoices(
  credits: ServerProviderResetCredits,
  input: ProviderConsumeResetCreditInput,
  now: number,
  compact = false,
  resolve: M = mFallback,
): ReadonlyArray<ResetCreditChoice> {
  const expiresIn = (at: string | undefined) =>
    at ? formatDuration(Date.parse(at) - now, resolve) : null;
  if (credits.options && "instanceId" in input) {
    return credits.options.map((option) => {
      const expires = expiresIn(option.expiresAt);
      const values = { label: option.label, count: option.availableCount };
      return {
        key: option.creditId,
        summary: expires
          ? resolve(
              msg`${{ label: values.label }} · ${{ count: values.count }} left · expires in ${{ expires }}`,
            )
          : resolve(msg`${{ label: values.label }} · ${{ count: values.count }} left`),
        actionLabel: resolve(msg({ context: "button that redeems a reset credit" })`Use`),
        confirmDescription: resolve(
          msg`${{ label: option.label }}: ${{ description: option.description }} This cannot be undone.`,
        ),
        availableCount: option.availableCount,
        input: { ...input, creditId: option.creditId },
      };
    });
  }
  const count = credits.availableCount;
  const expires = expiresIn(credits.nextExpiresAt);
  return [
    {
      key: "next",
      summary:
        count === 0
          ? resolve(msg("No reset credits banked"))
          : compact
            ? expires
              ? resolve(msg`${{ count }} banked · expires in ${{ expires }}`)
              : resolve(msg`${{ count }} banked`)
            : expires
              ? resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked · next expires in ${{ expires }}`,
                      other: part`${{ count }} reset credits banked · next expires in ${{ expires }}`,
                    },
                  )}`,
                )
              : resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked`,
                      other: part`${{ count }} reset credits banked`,
                    },
                  )}`,
                ),
      actionLabel: resolve(msg("Use reset")),
      confirmDescription: resolve(
        msg(
          "This redeems one credit on your account and clears the current rate-limit windows. It cannot be undone.",
        ),
      ),
      availableCount: count,
      input,
    },
  ];
}

/**
 * `full` reads "resets in 2h 5m", `in` reads "in 2h 5m", `refill` reads "↻ 2h 5m".
 * @public
 */
export function formatResetsIn(
  window: ServerProviderUsageWindow,
  now: number,
  resolve: M = mFallback,
  style: "full" | "in" | "refill" = "full",
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  // `in` follows "Resets <time>", so it never says "resets" again.
  if (style === "in" && countdown.kind !== "in") {
    return countdown.kind === "now"
      ? resolve(msg({ context: "a usage window resets now, after its reset time" })`now`)
      : resolve(msg({ context: "a usage window resets in a moment" })`momentarily`);
  }
  if (countdown.kind === "now") return resolve(msg("resets now"));
  if (countdown.kind === "momentarily") return resolve(msg("Resets momentarily"));
  const duration = formatDuration(countdown.ms, resolve);
  if (style === "in") {
    return resolve(msg({ context: "time until a usage window resets" })`in ${{ duration }}`);
  }
  if (style === "refill") return resolve(msg`↻ ${{ duration }}`);
  return resolve(msg`resets in ${{ duration }}`);
}
