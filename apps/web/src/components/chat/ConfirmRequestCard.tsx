import {
  confirmArchiveId,
  confirmEnrollmentStore,
  confirmProblemText,
  confirmRequestRow,
  createConfirmCard,
  type ConfirmCard,
  type ConfirmCardState,
  type ConfirmDevice,
  type ConfirmRequestItem,
  type ConfirmStanding,
  type ConfirmStatement,
} from "@t3tools/client-runtime/confirm-request";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  ConfirmRequestAsk,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { Plural, T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, CircleHelpIcon, LockIcon, MinusIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { WorkLogRow } from "./WorkLog";

const ENROLLMENTS_KEY = "t3code:confirm-devices:v1";
const enrollmentSlot = {
  get: async () => window.localStorage.getItem(ENROLLMENTS_KEY),
  set: async (value: string) => window.localStorage.setItem(ENROLLMENTS_KEY, value),
};

/** Only the Mac app can ask for a finger; a browser tab shows the email and no Confirm. */
function readDevice(): ConfirmDevice | null {
  const confirmKey = window.desktopBridge?.confirmKey;
  if (confirmKey === undefined) return null;
  return {
    name: "Mac",
    makeKey: async () => {
      const made = await confirmKey.make();
      if (!made.ok) throw new Error(made.message);
      return made;
    },
    sign: (input) => confirmKey.sign(input),
  };
}

/** Fork: the owner's confirm, in the secret card's place and look. */
export function ConfirmRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: ConfirmRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
}) {
  const messages = useMessages();
  const [openedAt] = useState(() => Date.now());
  const row = confirmRequestRow(props.item, props.visibility, openedAt, messages);
  if (row === null) {
    return (
      <LiveConfirmCard key={props.item.id} environmentId={props.environmentId} item={props.item} />
    );
  }
  return (
    <OutcomeRow
      outcome={
        props.visibility !== "local"
          ? "elsewhere"
          : props.item.secretStatus === "saved"
            ? "done"
            : "not-done"
      }
      said={row}
    />
  );
}

function OutcomeRow(props: { readonly outcome: string; readonly said: string }) {
  const Icon =
    props.outcome === "done"
      ? CheckIcon
      : props.outcome === "not-done"
        ? MinusIcon
        : props.outcome === "elsewhere"
          ? LockIcon
          : CircleHelpIcon;
  return (
    <WorkLogRow
      data-v2-item-type="secret_request"
      icon={<Icon className="size-3.5 text-icon-muted" aria-hidden />}
      label={props.said}
    />
  );
}

function useConfirmCard(environmentId: EnvironmentId, item: ConfirmRequestItem) {
  const askServer = useAtomCommand(serverEnvironment.askConfirmRequest, {
    label: "ask confirm request",
    // The card shows it, and a poll would repeat it.
    reportFailure: false,
    reportDefect: false,
  });
  const [card] = useState<ConfirmCard>(() =>
    createConfirmCard({
      confirmUrl: item.confirmUrl,
      device: readDevice(),
      store: confirmEnrollmentStore(
        confirmArchiveId(environmentId, item.confirmUrl),
        enrollmentSlot,
      ),
      ask: async (ask: ConfirmRequestAsk) => {
        const result = await askServer({
          environmentId,
          input: { threadId: item.threadId, turnItemId: item.id, ask },
        });
        if (result._tag === "Success") return result.value;
        throw squashAtomCommandFailure(result);
      },
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Polls the archive while the card is on screen.
  useEffect(() => card.start(), [card]);
  return [card, useSyncExternalStore(card.subscribe, card.getState)] as const;
}

function LiveConfirmCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: ConfirmRequestItem;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [card, state] = useConfirmCard(props.environmentId, props.item);
  const { standing } = state;
  if (standing.kind === "ended") {
    return <OutcomeRow outcome={standing.outcome} said={standing.said} />;
  }
  if (standing.kind === "setup" && state.device.kind === "enrolled" && !state.setUpAgain) {
    return <OutcomeRow outcome="done" said={gt`This Mac can confirm sending.`} />;
  }
  const problem = state.problem;
  return (
    <section
      data-v2-item-type="secret_request"
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4"
    >
      {standing.kind === "waiting" || standing.kind === "confirmed" ? (
        <Statement statement={standing.statement} />
      ) : (
        <p className="text-sm font-medium text-foreground">
          <Notice standing={standing} />
        </p>
      )}
      {standing.kind === "confirmed" ? (
        <Countdown card={card} state={state} secondsLeft={standing.secondsLeft} />
      ) : (
        <Buttons card={card} state={state} />
      )}
      {problem !== null ? (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {confirmProblemText(problem, messages)}
        </p>
      ) : null}
    </section>
  );
}

function Notice(props: { readonly standing: ConfirmStanding }): ReactNode {
  switch (props.standing.kind) {
    case "loading":
      return <T>Asking the life archive…</T>;
    case "unreachable":
      return <T>Could not reach the life archive. Trying again…</T>;
    case "update":
      return <T>Update the app</T>;
    case "setup":
      return <T>Confirm sending with this device</T>;
    default:
      return null;
  }
}

/** Everything that is signed for the owner to read, whole and as plain text. */
function Statement(props: { readonly statement: ConfirmStatement }) {
  const { statement } = props;
  return (
    <>
      <p className="text-sm font-medium whitespace-pre-wrap wrap-anywhere text-foreground">
        {statement.title}
      </p>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {statement.fields.map((field, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- Two fields may share a name.
          <div key={index} className="col-span-2 grid grid-cols-subgrid">
            <dt className="text-muted-foreground">{field.name}</dt>
            <dd className="whitespace-pre-wrap wrap-anywhere text-foreground">{field.value}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-border/60 pt-3 text-sm whitespace-pre-wrap wrap-anywhere text-foreground">
        {statement.body}
      </p>
    </>
  );
}

function Countdown(props: {
  readonly card: ConfirmCard;
  readonly state: ConfirmCardState;
  readonly secondsLeft: number;
}) {
  const { secondsLeft } = props;
  return (
    <div className="flex min-h-8 min-w-0 items-center justify-between gap-3 border-t border-border/60 pt-3">
      <p role="status" className="text-sm font-medium tabular-nums text-foreground">
        {secondsLeft > 0 ? (
          <T>
            <Plural n={secondsLeft} one={<>Sending in 1 second</>}>
              Sending in <Var>{secondsLeft}</Var> seconds
            </Plural>
          </T>
        ) : (
          <T>Sending…</T>
        )}
      </p>
      {secondsLeft > 0 ? (
        <Button
          variant="destructive"
          disabled={props.state.busy}
          onClick={() => void props.card.stop()}
        >
          <T context="verb, stops the email from being sent">Stop</T>
        </Button>
      ) : null}
    </div>
  );
}

function Buttons(props: { readonly card: ConfirmCard; readonly state: ConfirmCardState }) {
  const { card, state } = props;
  const { standing, device, busy } = state;
  const waiting = standing.kind === "waiting" ? standing : null;
  if (waiting === null && standing.kind !== "setup") return null;
  return (
    <div className="flex min-w-0 flex-col gap-3 border-t border-border/60 pt-3">
      {device.kind === "pending" ? <EnrollmentCode code={device.code} /> : null}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {device.kind === "unsupported" ? (
          <p className="me-auto text-sm text-muted-foreground">
            <T>Open T3 Code on your iPhone or Mac to confirm.</T>
          </p>
        ) : null}
        {waiting !== null ? (
          <Button variant="outline" disabled={busy} onClick={() => void card.reject()}>
            <T context="verb, refuses to send the email">Reject</T>
          </Button>
        ) : null}
        {device.kind === "none" || (device.kind === "enrolled" && state.setUpAgain) ? (
          <Button
            variant={device.kind === "none" ? "default" : "outline"}
            disabled={busy}
            onClick={() => void card.setUp()}
          >
            {device.kind === "none" ? (
              <T>Set up this Mac to confirm</T>
            ) : (
              <T>Set up this Mac again</T>
            )}
          </Button>
        ) : null}
        {waiting !== null && device.kind === "enrolled" ? (
          <Button disabled={busy} onClick={() => void card.confirm(waiting)}>
            {waiting.statement.button}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function EnrollmentCode(props: { readonly code: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-sm">
      <p className="text-muted-foreground">
        <T>
          To let this Mac confirm, run this in the life archive's folder on its computer, then type
          that computer's password:
        </T>
      </p>
      <code className="font-mono text-sm wrap-anywhere text-foreground select-all">
        npm run module -- mail device add {props.code}
      </code>
    </div>
  );
}
