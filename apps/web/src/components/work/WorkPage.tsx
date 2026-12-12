import { useAtomValue } from "@effect/atom-react";
import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type WorkItem,
  type WorkReason,
  type WorkView,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { useState, type ReactNode } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { ScrollArea } from "../ui/scroll-area";
import { Skeleton } from "../ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { WorkspacePageContainer } from "../WorkspacePageContainer";

const DAY_MS = 86_400_000;

/** Whole days from a date or instant in the record to the moment the server made the page. */
const daysBefore = (generatedAt: string, since: string) =>
  Math.max(0, Math.floor((Date.parse(generatedAt) - Date.parse(since)) / DAY_MS));

/** A question the user can answer now: asked, and not put off to a day still ahead. */
const asksNow = (reason: WorkReason) =>
  reason.kind === "decision" && (reason.until === null || reason.due);

const askedAt = (item: WorkItem) => item.reasons.find(asksNow)?.since ?? null;

/** Oldest question first; one with no recorded time goes last. */
const byAskedAt = (left: WorkItem, right: WorkItem) =>
  (askedAt(left) ?? "9").localeCompare(askedAt(right) ?? "9");

const formatDay = (locale: string, day: string) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day.slice(0, 10)}T00:00:00Z`),
  );

/**
 * Fork: the read-only page of the work record. It has no buttons that change work: in this
 * phase every change goes through `t3-work`.
 */
export function WorkPage() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  return (
    <AppRouteModal label={gt`Work`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-1 border-b ps-5 pe-2">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Work</T>
          </h1>
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          <WorkspacePageContainer width="wide">
            {environmentId === null ? (
              <Notice>
                <T>Connect an environment to see its work.</T>
              </Notice>
            ) : (
              <WorkRecord environmentId={environmentId} />
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}

function Notice({ children }: { readonly children: ReactNode }) {
  return <p className="py-12 text-center text-sm text-muted-foreground">{children}</p>;
}

function WorkRecord({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const canRead = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const result = useAtomValue(serverEnvironment.workPage({ environmentId, input: {} }));
  if (!canRead) {
    return (
      <Notice>
        <T>This session is not allowed to read the work record.</T>
      </Notice>
    );
  }
  if (AsyncResult.isSuccess(result)) {
    const { view, problem } = result.value;
    const words =
      problem === null ? null : problem.away ? (
        view === null ? (
          <T>The work record's program is not running.</T>
        ) : (
          <T>
            The work record's program is not running. This is the record as it last answered, so it
            may be out of date.
          </T>
        )
      ) : (
        problem.detail
      );
    if (view === null) return <Notice>{words}</Notice>;
    return (
      <>
        {words === null ? null : (
          <Alert variant="warning" size="compact" role="status">
            <AlertDescription>{words}</AlertDescription>
          </Alert>
        )}
        <WorkRecordView view={view} />
      </>
    );
  }
  if (AsyncResult.isFailure(result)) {
    const error = Cause.squash(result.cause);
    return (
      <Notice>
        {error instanceof Error ? error.message : <T>The work record did not load.</T>}
      </Notice>
    );
  }
  return (
    <div className="flex flex-col gap-6" aria-busy>
      <div className="grid gap-3 sm:grid-cols-2">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="h-36 sm:col-span-2" />
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}

function WorkRecordView({ view }: { readonly view: WorkView }) {
  const { counts } = view;
  if (counts.running + counts.ready + counts.waiting + counts.done === 0) {
    return (
      <Notice>
        <T>
          The work record is empty. <code>t3-work import</code> fills it from a Markdown backlog.
        </T>
      </Notice>
    );
  }
  const waiting = view.items.filter((item) => item.status === "waiting");
  const groups = {
    onUser: waiting.filter((item) => item.reasons.some(asksNow)).toSorted(byAskedAt),
    running: view.items.filter((item) => item.status === "running"),
    ready: view.items.filter((item) => item.status === "ready"),
    waiting: waiting.filter((item) => !item.reasons.some(asksNow)),
  };
  return (
    <>
      <HealthNumbers view={view} />
      <div className="flex flex-col gap-2">
        {groups.onUser.length === 0 ? null : (
          <WorkGroup
            title={<T>Waiting on you</T>}
            items={groups.onUser}
            generatedAt={view.generatedAt}
            startsOpen
          />
        )}
        <WorkGroup
          title={<T>Running</T>}
          items={groups.running}
          generatedAt={view.generatedAt}
          startsOpen
        />
        <WorkGroup
          title={<T>Ready</T>}
          items={groups.ready}
          generatedAt={view.generatedAt}
          startsOpen
        />
        <WorkGroup
          title={<T context="tasks that wait on something other than the user">Waiting</T>}
          items={groups.waiting}
          generatedAt={view.generatedAt}
          startsOpen={false}
        />
      </div>
      <CheckResult view={view} />
    </>
  );
}

function Tile({
  label,
  value,
  children,
}: {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-4">
      <h2 className="text-xs font-medium text-muted-foreground">{label}</h2>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {children ? <div className="text-xs text-muted-foreground">{children}</div> : null}
    </section>
  );
}

function HealthNumbers({ view }: { readonly view: WorkView }) {
  const gt = useGT();
  const locale = useLocale();
  const { readyNotStarted, waitingOnUser, nights } = view.health;
  const readyDays =
    readyNotStarted.oldestOpenedOn === null
      ? null
      : daysBefore(view.generatedAt, readyNotStarted.oldestOpenedOn);
  const askedDays =
    waitingOnUser.oldestAskedAt === null
      ? null
      : daysBefore(view.generatedAt, waitingOnUser.oldestAskedAt);
  const { count: questions, undated } = waitingOnUser;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Tile label={<T>Ready, not started</T>} value={readyNotStarted.count}>
        {readyDays === null
          ? gt`Nothing is waiting to start.`
          : gt`The oldest was opened ${plural({ days: readyDays }, { one: part`${{ days: readyDays }} day`, other: part`${{ days: readyDays }} days` })} ago.`}
      </Tile>
      <Tile
        label={<T>Oldest question waiting on you</T>}
        value={
          askedDays === null
            ? gt({ context: "no question is waiting" })`None`
            : gt`${plural({ days: askedDays }, { one: part`${{ days: askedDays }} day`, other: part`${{ days: askedDays }} days` })}`
        }
      >
        {gt`${plural({ questions }, { one: part`${{ questions }} question is waiting`, other: part`${{ questions }} questions are waiting` })}, not counting ones you put off.`}
        {undated === 0
          ? null
          : ` ${gt`${plural({ undated }, { one: part`${{ undated }} has no time recorded`, other: part`${{ undated }} have no time recorded` })}.`}`}
      </Tile>
      <section className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-4 sm:col-span-2">
        <h2 className="text-xs font-medium text-muted-foreground">
          <T>Started and landed, last 7 nights</T>
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <T>Night of</T>
              </TableHead>
              {nights.map((night) => (
                <TableHead key={night.night} className="text-end">
                  {formatDay(locale, night.night)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableHead scope="row">
                <T>Started</T>
              </TableHead>
              {nights.map((night) => (
                <TableCell key={night.night} className="text-end">
                  {night.started ?? "–"}
                </TableCell>
              ))}
            </TableRow>
            <TableRow>
              <TableHead scope="row">
                <T>Landed</T>
              </TableHead>
              {nights.map((night) => (
                <TableCell key={night.night} className="text-end">
                  {night.landed}
                  {night.approximate ? "*" : null}
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Table>
        {nights.some((night) => night.approximate) ? (
          <p className="text-xs text-muted-foreground">
            <T>
              * Counted from the closing dates of the morning after, which cover that whole day.
              Starts are counted from the day the record began.
            </T>
          </p>
        ) : null}
      </section>
    </div>
  );
}

function WorkGroup({
  title,
  items,
  generatedAt,
  startsOpen,
}: {
  readonly title: ReactNode;
  readonly items: ReadonlyArray<WorkItem>;
  readonly generatedAt: string;
  readonly startsOpen: boolean;
}) {
  const [expanded, setExpanded] = useState(startsOpen);
  return (
    <section className="flex min-w-0 flex-col">
      <CollapsibleSectionHeader
        expanded={expanded}
        tone="emphasized"
        accessory={<span className="shrink-0 text-xs tabular-nums">{items.length}</span>}
        onClick={() => setExpanded(!expanded)}
      >
        {title}
      </CollapsibleSectionHeader>
      {expanded ? (
        items.length === 0 ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            <T>Nothing here.</T>
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col">
            {items.map((item) => (
              <WorkRow key={item.slug} item={item} generatedAt={generatedAt} />
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}

function WorkRow({ item, generatedAt }: { readonly item: WorkItem; readonly generatedAt: string }) {
  const gt = useGT();
  const days = item.openedOn === null ? null : daysBefore(generatedAt, item.openedOn);
  const facts = [
    item.slug,
    item.project,
    days === null
      ? null
      : gt`opened ${plural({ days }, { one: part`${{ days }} day`, other: part`${{ days }} days` })} ago`,
  ].filter((fact) => fact !== null);
  // A blocked reason's detail is the name of the task it waits for; the others carry words.
  const blockers = item.reasons.filter((reason) => reason.kind === "blocked");
  const words = item.reasons.find((reason) => reason.kind !== "blocked" && reason.detail !== "");
  const badges = item.reasons.filter(
    (reason) => reason.kind !== "blocked" || reason === blockers[0],
  );
  return (
    <li className="flex min-w-0 items-start gap-3 border-b border-border/50 px-2 py-2 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="line-clamp-2 text-sm">{item.title}</span>
        <span className="truncate text-xs text-muted-foreground">{facts.join(" · ")}</span>
        {words === undefined ? null : (
          <span className="line-clamp-2 text-xs text-muted-foreground">{words.detail}</span>
        )}
        {blockers.length === 0 ? null : (
          <span className="line-clamp-2 text-xs text-muted-foreground">
            {gt`Waits for ${{ tasks: blockers.map((reason) => reason.detail).join(", ") }}`}
          </span>
        )}
      </div>
      {badges.length === 0 ? null : (
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          {badges.map((reason) => (
            <ReasonBadge key={reason.kind} reason={reason} />
          ))}
        </div>
      )}
    </li>
  );
}

function ReasonBadge({ reason }: { readonly reason: WorkReason }) {
  const gt = useGT();
  const locale = useLocale();
  const until = reason.until === null ? null : formatDay(locale, reason.until);
  const label = {
    decision: until === null || reason.due ? gt`Your decision` : gt`Put off until ${{ until }}`,
    blocked: gt({ context: "a task waits on another task" })`Blocked`,
    idea: gt({ context: "a task that is only an idea so far" })`Idea`,
    parked: gt({ context: "a task the user set aside" })`Set aside`,
    "not-before": until === null ? gt`Later` : gt`Not before ${{ until }}`,
    external: gt`Waiting on someone else`,
    "no-room": gt`No room to run`,
    "needs-brief": gt`Needs a brief`,
  }[reason.kind];
  return (
    <>
      <Badge variant={asksNow(reason) ? "warning" : "outline"} size="sm">
        {label}
      </Badge>
      {reason.due ? (
        <Badge variant="info" size="sm">
          {gt({ context: "a wait whose date has come, so someone must clear it" })`Due`}
        </Badge>
      ) : null}
    </>
  );
}

function CheckResult({ view }: { readonly view: WorkView }) {
  const locale = useLocale();
  const { lastCheckedAt, findings } = view.check;
  if (lastCheckedAt === null) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>The record has not been checked against its rules yet. It is checked once a night.</T>
      </p>
    );
  }
  const checked = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(lastCheckedAt));
  if (findings.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>
          Checked against its rules <Var>{checked}</Var>: nothing wrong.
        </T>
      </p>
    );
  }
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border p-4">
      <h2 className="text-xs font-medium">
        <T>
          Checked <Var>{checked}</Var>: the record breaks its own rules here
        </T>
      </h2>
      <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
        {findings.map((finding) => (
          <li key={`${finding.rule}:${finding.slug ?? ""}:${finding.detail}`}>
            {finding.slug === null ? finding.detail : `${finding.slug}: ${finding.detail}`}
          </li>
        ))}
      </ul>
    </section>
  );
}
