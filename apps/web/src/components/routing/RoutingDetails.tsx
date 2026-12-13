import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  type RoutingBoard,
  type RoutingRow,
  formatRoutingDay,
  routingThinking,
} from "@t3tools/client-runtime/model-routing";
import { T, useMessages } from "gt-react";
import { LockIcon, MinusIcon, PlusIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { timestampLocale } from "../../timestampFormat";
import { DialogPanel } from "../ui/dialog";
import { RoutedModelLabel } from "./RoutedModelLabel";

export const ROUTING_SERIF = "font-serif font-medium tracking-tight";

const CAPTION = "text-sm text-muted-foreground";

export function NeedsYes({ className = "" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-1.25 font-medium text-warning-foreground ${className}`}>
      <LockIcon aria-hidden className="size-[1em] shrink-0" strokeWidth={2.25} />
      <T>needs your yes</T>
    </span>
  );
}

/** One kind of work in full: when it applies, who gets it and why. */
export function RuleDetails({ board, row }: { board: RoutingBoard; row: RoutingRow }) {
  return (
    <DialogPanel>
      <div>
        <span className={CAPTION}>
          <T>Kind of work</T>
        </span>
        <DialogPrimitive.Title
          className={`mt-1 me-6 text-3xl leading-tight text-balance ${ROUTING_SERIF}`}
        >
          {row.rule.work}
        </DialogPrimitive.Title>
        <RuleBody row={row}>
          {row.rule.needsYes ? <NeedsYes className="mt-2.5 text-base" /> : null}
        </RuleBody>
        <div className="mt-5 border-y py-5">
          <div className="flex flex-wrap items-center gap-x-5.5 gap-y-3.5">
            {row.models.map((model, index) => (
              <Fragment key={model}>
                {index === 0 ? null : (
                  <span className={`text-lg text-muted-foreground italic ${ROUTING_SERIF}`}>
                    <T context="between two models, either of which may do the work">or</T>
                  </span>
                )}
                <RoutedModelLabel model={board.models[model]!} />
              </Fragment>
            ))}
          </div>
          {row.rule.note === undefined ? null : (
            <p className="mt-2.5 text-sm text-muted-foreground">{row.rule.note}</p>
          )}
        </div>
        <RuleReason row={row} className="mt-5.5 text-xl" />
      </div>
    </DialogPanel>
  );
}

/** One model and every kind of work it does, each opening in place. */
export function ModelDetails({ board, index }: { board: RoutingBoard; index: number }) {
  const model = board.models[index]!;
  return (
    <DialogPanel>
      <div>
        <DialogPrimitive.Title render={<div />}>
          <RoutedModelLabel model={model} />
        </DialogPrimitive.Title>
        <p className={`mt-6 mb-2.5 ${CAPTION}`}>
          <T>Kind of work</T>
        </p>
        {model.rows.map((at) => {
          const row = board.rows[at]!;
          return (
            <details key={row.rule.work} name="routing-rule" className="group border-t open:pb-4">
              <summary className="flex min-h-11.5 cursor-pointer list-none items-center gap-2.5 rounded-sm py-2.5 text-base outline-none group-open:font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
                <PlusIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground group-open:hidden"
                  strokeWidth={1.5}
                />
                <MinusIcon
                  aria-hidden
                  className="hidden size-4 shrink-0 text-muted-foreground group-open:block"
                  strokeWidth={1.5}
                />
                <span>
                  {row.rule.work}
                  {row.rule.needsYes ? <NeedsYes className="mt-1 text-sm" /> : null}
                </span>
              </summary>
              <div className="ps-6.5">
                <RuleBody row={row} />
                {row.models.length === 1 ? null : (
                  <p className="mt-2 text-sm text-muted-foreground">
                    {row.models.map((other) => board.models[other]!.name).join(" / ")}
                    {row.rule.note === undefined ? null : `, ${row.rule.note}`}
                  </p>
                )}
                <RuleReason row={row} className="mt-3 text-lg" />
              </div>
            </details>
          );
        })}
      </div>
    </DialogPanel>
  );
}

function RuleBody({ row, children }: { row: RoutingRow; children?: ReactNode }) {
  const m = useMessages();
  const { rule } = row;
  return (
    <>
      {rule.when === undefined ? null : (
        <p className="mt-2 text-base leading-normal">{rule.when}</p>
      )}
      {children}
      <dl className="mt-4 flex flex-wrap items-baseline gap-x-6.5 gap-y-2.5 text-base">
        <div className="flex items-baseline gap-1.5">
          <dt className={CAPTION}>
            <T context="label, how hard the model thinks">Thinks</T>
          </dt>
          <dd className="font-medium">{routingThinking(rule, m)}</dd>
        </div>
        {rule.since === undefined ? null : (
          <div className="flex items-baseline gap-1.5">
            <dt className={CAPTION}>
              <T context="label, the day a rule was made">Since</T>
            </dt>
            <dd className="font-medium">{formatRoutingDay(rule.since, timestampLocale)}</dd>
          </div>
        )}
      </dl>
    </>
  );
}

function RuleReason({ row, className }: { row: RoutingRow; className: string }) {
  const { why } = row.rule;
  if (why === undefined) return null;
  return why.quoted ? (
    <div className={className}>
      <p className={CAPTION}>
        <T>Why, your words</T>
      </p>
      <blockquote className="mt-2 font-serif leading-snug tracking-tight text-pretty">
        “{why.text}”
      </blockquote>
    </div>
  ) : (
    <p className={cn(className, "text-base leading-normal")}>
      <span className={CAPTION}>
        <T context="label, the reason for a rule">Why</T>
      </span>
      : {why.text}
    </p>
  );
}
