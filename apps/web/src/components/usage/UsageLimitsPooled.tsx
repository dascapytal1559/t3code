import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitAccountRow,
  type LimitAccountTable,
  limitAccountTables,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  type ResetCreditChoice,
  resetCreditsForWindow,
} from "@t3tools/shared/usageLimits";
import { T, msg, useGT, useMessages, plural, part } from "gt-react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { AlertTriangleIcon, ExternalLinkIcon, TicketIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ensureLocalApi } from "../../localApi";
import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { useLimitsAge } from "./LimitsUpdated";
import { ResetCreditDialog, barColor, usePaceMark, useResetCredit } from "./UsageLimits";
import { limitsDriverLabel } from "./usageProviders";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatResetsIn,
  limitColumnLabel,
  limitSpokenColumnLabel,
  resetCreditChoices,
} from "@t3tools/shared/usageLimitsCopy";

const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

/** Fork: a provider's card, and the page's other cards in its shape, as the phone draws them. */
const CARD = "flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3";
const HEADING = "text-xs whitespace-nowrap text-muted-foreground";
/** A side limit's figure, on the lead figure's line height so both sit on one line across columns. */
const SIDE_FIGURE =
  "text-sm leading-6 font-medium whitespace-nowrap text-muted-foreground tabular-nums";

function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Account ${{ initials: accountInitials(email) }}`}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{ backgroundColor: `oklch(0.85 0.08 ${hue})`, color: `oklch(0.35 0.1 ${hue})` }}
    >
      {accountInitials(email)}
    </span>
  );
}

function AccountAvatar({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={account.displayName ?? limitsDriverLabel(account.driver)}
        accentColor={account.accentColor}
        showBadge={account.accentColor !== undefined}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}

/** Fork: the row's name, as the phone's: its number among the provider's accounts when it has one. */
function useAccountLabel() {
  const gt = useGT();
  return (account: LimitAccount) => {
    if (account.accountNumber !== null) return gt`Account ${{ number: account.accountNumber }}`;
    if (account.displayName) return account.displayName;
    if (!account.email) return limitsDriverLabel(account.driver);
    return accountInitials(account.email);
  };
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 text-foreground tabular-nums">{children}</span>
    </div>
  );
}

function SegmentPopover({
  account,
  window,
  label,
  description,
  reset,
  now,
  redeem,
  onRedeem,
}: {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly label: string;
  readonly description: string | undefined;
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const timeLeft = paceRemainingPercent(window, now);
  const resetsIn = formatResetsIn(window, now, m, "in");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const credits = resetCreditsForWindow(account.limits.resetCredits, window);
  const age = useLimitsAge(account.limits.checkedAt, account.checkedBy);
  const choices =
    redeem && account.redeem && credits?.availableCount
      ? resetCreditChoices(credits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} />
          <span className="truncate">
            {account.displayName ?? limitsDriverLabel(account.driver)}
          </span>
        </span>
        {account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {account.plan ? (
          <Row label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Row>
        ) : null}
        {where ? (
          <Row
            label={
              account.environments.length > 0
                ? gt`Signed in`
                : gt({ context: "signed in through a source" })`Via`
            }
          >
            {where}
          </Row>
        ) : null}
      </div>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <span className="flex flex-col gap-0.5 pb-1">
          <span className="font-medium text-foreground">{label}</span>
          {description ? <span className="text-muted-foreground">{description}</span> : null}
        </span>
        <Row label={gt({ context: "remaining usage" })`Left`}>{remaining}%</Row>
        {window.resetsAt ? (
          <Row label={gt({ context: "when the usage window resets" })`Resets`}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={gt`Even pace`}>{gt`${{ timeLeft }}% left by now`}</Row>
        ) : null}
        {reset && reset.restoresPercent > 0 ? (
          <Row label={gt({ context: "a reset credit restores part of the pool" })`Restores`}>
            {gt`+${{ percent: reset.restoresPercent }}% of pool`}
          </Row>
        ) : null}
        {age ? (
          <Row label={gt({ context: "when usage limits were last read" })`Updated`}>{age}</Row>
        ) : null}
      </div>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busy || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busy ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every limit on the page shares one popover, so hovering or clicking another limit moves it
 * instead of opening a second one. The payload is the limit it currently describes.
 */
type SegmentPayload = Omit<Parameters<typeof SegmentPopover>[0], "now" | "onRedeem">;
const SegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);

function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    displayLimitWindows(pool).some((window) =>
      window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      ),
    ),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the limit can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    <PopoverPopup side="top" sideOffset={6}>
      <SegmentPopover
        {...payload}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}

/**
 * Fork: one account's thin bar for one limit: the quota left in one colour, and the even-pace tick
 * across it in a gap cut from the bar. A side limit's bar is quiet, drawn at reduced strength.
 */
function ThinBar({
  window,
  color,
  quiet,
  now,
}: {
  readonly window: LimitPoolMember["window"] | null;
  readonly color: string;
  readonly quiet: boolean;
  readonly now: number;
}) {
  const [barRef, paceMark] = usePaceMark(window ? paceRemainingPercent(window, now) : null);
  return (
    <span ref={barRef} aria-hidden className="relative block h-[5px]">
      <span className="absolute inset-0" style={paceMark?.gap}>
        <span className="absolute inset-0 rounded-full bg-muted" />
        {window ? (
          <span
            className={cn("absolute inset-y-0 left-0 rounded-full", quiet && "opacity-40")}
            style={{ width: `${remainingPercent(window)}%`, backgroundColor: color }}
          />
        ) : null}
      </span>
      {paceMark ? (
        <span
          className={cn(
            "absolute -inset-y-[3px] w-0.5 -translate-x-1/2 rounded-full",
            quiet ? "bg-muted-foreground" : "bg-foreground",
          )}
          style={paceMark.tick}
        />
      ) : null}
    </span>
  );
}

/** Fork: a ticket and how many reset credits the account banks for one limit. */
function ResetBadge({ count, className }: { readonly count: number; readonly className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground tabular-nums",
        className,
      )}
    >
      <TicketIcon className="size-3 self-center" />
      {count}
    </span>
  );
}

/**
 * Fork: the room left of a side column's figures for its resets: a hidden badge with the column's
 * most resets keeps it as wide on every line. A column without resets keeps none.
 */
function ResetRoom({ most, count }: { readonly most: number; readonly count: number }) {
  if (most === 0) return null;
  return (
    <span className="grid h-6 items-center justify-items-end">
      <ResetBadge count={most} className="invisible col-start-1 row-start-1" />
      {count > 0 ? <ResetBadge count={count} className="col-start-1 row-start-1" /> : null}
    </span>
  );
}

/**
 * Fork: hidden copies of a side column's heading and of "100%", so every side column is as wide as
 * the wider of the two and the heading line and rows line up without measuring.
 */
function SideWidth({ heading }: { readonly heading: string | null }) {
  return (
    <>
      {heading ? (
        <span aria-hidden className={cn(HEADING, "invisible h-0 overflow-hidden")}>
          {heading}
        </span>
      ) : null}
      <span aria-hidden className={cn(SIDE_FIGURE, "invisible h-0 overflow-hidden")}>
        100%
      </span>
    </>
  );
}

/**
 * Fork: a provider's limits as a row per account, as the phone draws them. The lead limit (the
 * weekly, or the provider's first) stretches with its figure at the right; every other limit is a
 * narrow, quieter side column with its figure centred. Headings sit on the card's title line. A
 * provider's only account shows no name, only when its lead limit resets.
 */
function ProviderLimitsCard({
  pool,
  table: { group, columns, columnResets, rows },
  now,
}: {
  readonly pool: LimitPool;
  readonly table: LimitAccountTable;
  readonly now: number;
}) {
  const m = useMessages();
  const label = useAccountLabel();
  const headings = columns.map((column) => limitColumnLabel(pool, column, m));
  const color = barColor(pool.driver);
  return (
    <section className={CARD}>
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ProviderLimitsTitle pool={pool} group={group} />
          {headings[0] ? <span className={HEADING}>{headings[0]}</span> : null}
        </div>
        {columns.slice(1).map((column, index) => {
          const heading = headings[index + 1] ?? null;
          return (
            <div key={`${column.kind}:${column.id}`} className="flex gap-0.75">
              {columnResets[index + 1] ? (
                <ResetBadge count={columnResets[index + 1]!} className="invisible" />
              ) : null}
              <span className="grid justify-items-center">
                <SideWidth heading={heading} />
                <span className={HEADING}>{heading}</span>
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-3">
        {rows.map((row) => (
          <AccountLimitRow
            key={row.account.key}
            row={row}
            pool={pool}
            name={rows.length === 1 ? null : label(row.account)}
            spokenName={label(row.account)}
            columns={columns}
            columnResets={columnResets}
            headings={headings}
            color={normalizeProviderAccentColor(row.account.accentColor) ?? color}
            now={now}
          />
        ))}
      </div>
    </section>
  );
}

/** Fork: a card per allowance the provider meters apart; most providers have one. */
function ProviderLimitCards({ pool, now }: { readonly pool: LimitPool; readonly now: number }) {
  const tables = limitAccountTables(pool);
  if (tables.length === 0) {
    return (
      <section className={CARD}>
        <ProviderLimitsTitle pool={pool} group={null} />
      </section>
    );
  }
  return tables.map((table) => (
    <ProviderLimitsCard key={table.group ?? ""} pool={pool} table={table} now={now} />
  ));
}

function ProviderLimitsTitle({
  pool,
  group,
}: {
  readonly pool: LimitPool;
  readonly group: string | null;
}) {
  const driverLabel = limitsDriverLabel(pool.driver);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <ProviderInstanceIcon
        driverKind={pool.driver}
        displayName={driverLabel}
        indicatorBackground="var(--card)"
        className="size-4 shrink-0"
        iconClassName="size-4 text-foreground/80"
      />
      <h2 className="flex min-w-0 gap-2 text-sm font-medium text-foreground">
        <span className={group ? "shrink-0" : "truncate"}>{driverLabel}</span>
        {group ? <span className="truncate font-normal text-muted-foreground">{group}</span> : null}
      </h2>
    </div>
  );
}

type AccountLimitRowProps = {
  readonly row: LimitAccountRow;
  readonly pool: LimitPool;
  readonly name: string | null;
  readonly spokenName: string;
  readonly columns: readonly LimitPoolWindow[];
  readonly columnResets: readonly number[];
  readonly headings: ReadonlyArray<string | null>;
  readonly color: string;
  readonly now: number;
};

/** The confirm is a sibling of the popover, not a child: dialogs stack under popovers. */
function AccountLimitRow(props: AccountLimitRowProps) {
  const redeemAt = props.row.account.redeem;
  return redeemAt ? (
    <RedeemableRow redeemAt={redeemAt} {...props} />
  ) : (
    <AccountLimitCells redeem={null} {...props} />
  );
}

function RedeemableRow({
  redeemAt,
  ...props
}: AccountLimitRowProps & { readonly redeemAt: NonNullable<LimitAccount["redeem"]> }) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <div className="flex flex-col gap-1">
      <AccountLimitCells redeem={redeem} {...props} />
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busy || redeem.status ? (
        <span role="status" className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{props.spokenName}</span>{" "}
          {redeem.busy ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </div>
  );
}

function AccountLimitCells({
  row,
  pool,
  name,
  spokenName,
  columns,
  columnResets,
  headings,
  color,
  now,
  redeem,
}: AccountLimitRowProps & { readonly redeem: ReturnType<typeof useResetCredit> | null }) {
  const popover = use(SegmentPopoverContext) ?? undefined;
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex gap-3">
      {row.cells.map((cell, index) => {
        const column = columns[index]!;
        const heading = headings[index] ?? null;
        const lead = index === 0;
        const window = cell?.member.window ?? null;
        const resets = cell?.resets ?? 0;
        const percent = window ? remainingPercent(window) : null;
        const resetsIn = window ? formatResetsIn(window, now, m) : null;
        const figure = percent === null ? "" : `${percent}%`;
        const content = lead ? (
          <>
            <span className="flex h-6 min-w-0 items-baseline gap-2">
              {name ? (
                <span className="min-w-0 shrink truncate text-sm font-medium text-foreground">
                  {name}
                </span>
              ) : null}
              {resetsIn ? (
                <span className="min-w-0 shrink truncate text-xs text-muted-foreground/70 tabular-nums">
                  {resetsIn}
                </span>
              ) : null}
              {resets > 0 ? <ResetBadge count={resets} className="ms-auto" /> : null}
              <span
                className={cn(
                  "text-base leading-6 font-semibold text-foreground tabular-nums",
                  resets > 0 ? null : "ms-auto",
                )}
              >
                {figure}
              </span>
            </span>
            <ThinBar window={window} color={color} quiet={false} now={now} />
          </>
        ) : (
          <>
            <ResetRoom most={columnResets[index] ?? 0} count={resets} />
            <span className="flex flex-col gap-1.75">
              <span className="grid justify-items-center">
                <SideWidth heading={heading} />
                <span className={cn(SIDE_FIGURE, "h-6")}>{figure}</span>
              </span>
              <ThinBar window={window} color={color} quiet now={now} />
            </span>
          </>
        );
        const key = `${column.kind}:${column.id}`;
        const className = lead ? "flex min-w-0 flex-1 flex-col gap-1.75" : "flex gap-0.75";
        if (!cell || !window || percent === null) {
          return (
            <div key={key} className={className}>
              {content}
            </div>
          );
        }
        const pace = lead ? paceOf(window, now) : null;
        const paceLabel = pace ? m(PACE_LABEL[pace]) : null;
        const values = {
          account: spokenName,
          window: limitSpokenColumnLabel(pool, column, m),
          remaining: percent,
        };
        const spoken =
          resetsIn && paceLabel
            ? gt`${{ account: values.account }}, ${{ window: values.window }}: ${{ remaining: values.remaining }}% left, ${{ pace: paceLabel }}, ${{ resetsIn }}`
            : resetsIn
              ? gt`${{ account: values.account }}, ${{ window: values.window }}: ${{ remaining: values.remaining }}% left, ${{ resetsIn }}`
              : paceLabel
                ? gt`${{ account: values.account }}, ${{ window: values.window }}: ${{ remaining: values.remaining }}% left, ${{ pace: paceLabel }}`
                : gt`${{ account: values.account }}, ${{ window: values.window }}: ${{ remaining: values.remaining }}% left`;
        const banked =
          resets > 0
            ? gt`${plural(
                { count: resets },
                {
                  one: part`${{ count: resets }} reset credit banked`,
                  other: part`${{ count: resets }} reset credits banked`,
                },
              )}`
            : null;
        const details =
          pool.driver === "cursor" ? cursorUsageWindowDetails(column.id, pool, m) : undefined;
        const payload: SegmentPayload = {
          account: row.account,
          window,
          label: details?.label ?? window.label,
          description: details?.description,
          reset: column.resets.find((entry) => entry.member.account.key === row.account.key),
          redeem,
        };
        return (
          <PopoverTrigger
            key={key}
            handle={popover}
            payload={payload}
            openOnHover
            render={
              <button
                type="button"
                aria-label={banked ? `${spoken}, ${banked}` : spoken}
                className={cn(
                  className,
                  "cursor-pointer rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                )}
              />
            }
          >
            {content}
          </PopoverTrigger>
        );
      })}
    </div>
  );
}

export function UsageLimitsPooled({
  presentations,
  now,
}: {
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const quotaSources = collectHttpQuotaSources(presentations);
  const notices = collectLimitNotices(presentations, m);
  const externalLinks = collectExternalUsageLinks(presentations, m);
  return (
    <div className="flex flex-col gap-3">
      {pools.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No provider on the selected environments reports subscription limits.</T>
        </p>
      ) : null}
      {/* Fork: the phone's cards, side by side where the page has room for two. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] items-start gap-3">
        {quotaSources.map((source) => (
          <section key={source.key} className={CARD}>
            <h2 className="text-sm font-medium text-foreground">{source.label}</h2>
            {source.quotaAccounts?.map((account) => (
              <div key={account.id} className="flex flex-col gap-0.5">
                <h3 className="text-sm font-medium text-foreground">{account.label}</h3>
                {account.windows.map((window) => {
                  const reset = formatResetsIn(window, now, m);
                  return (
                    <div
                      key={window.id}
                      className="flex justify-between gap-3 text-sm text-muted-foreground"
                    >
                      <span>{window.label}</span>
                      <span>
                        {gt`${{ remaining: remainingPercent(window) }}% left`}
                        {reset ? ` · ${reset}` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </section>
        ))}
        <SegmentPopoverContext value={segmentPopover}>
          {pools.map((pool) => (
            <ProviderLimitCards key={pool.driver} pool={pool} now={now} />
          ))}
        </SegmentPopoverContext>
        {externalLinks.map((link) => (
          <section key={link.url} className={CARD}>
            <div className="flex min-w-0 items-center gap-2">
              {link.url === CHATGPT_USAGE_URL ? (
                <OpenAI className="size-4 shrink-0" aria-hidden="true" />
              ) : null}
              <h2 className="truncate text-sm font-medium text-foreground">{link.label}</h2>
            </div>
            <p className="text-xs break-words text-muted-foreground">{link.accounts.join(", ")}</p>
            {link.url === CHATGPT_USAGE_URL ? (
              <p className="text-xs text-muted-foreground">
                <T>View usage in ChatGPT with your connected account.</T>
              </p>
            ) : link.message ? (
              <p className="text-xs text-muted-foreground">{link.message}</p>
            ) : null}
            <Button
              variant="ghost-muted"
              size="xs"
              className="self-start"
              onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
            >
              {gt`Manage usage`}
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
            </Button>
          </section>
        ))}
      </div>
      <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
        {({ payload }) =>
          payload ? (
            <ActiveSegmentPopover
              handle={segmentPopover}
              actions={segmentPopoverActions}
              payload={payload}
              pools={pools}
              now={now}
            />
          ) : null
        }
      </Popover>
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
