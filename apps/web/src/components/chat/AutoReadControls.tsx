import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { HeadphonesIcon, PauseIcon, PlayIcon, RotateCcwIcon, SkipForwardIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import type { PointerEvent } from "react";

import {
  autoReadAgentNameAtom,
  autoReadAtom,
  autoReadAvailable,
  controlAutoRead,
  startAutoRead,
  stopAutoRead,
  type AutoReadView,
} from "~/readAloud/autoReadStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { VoiceInputPill } from "./VoiceInputPill";

const keepFocus = (event: PointerEvent) => event.preventDefault();

function isThread(view: AutoReadView | null, threadRef: ScopedThreadRef | null): boolean {
  return (
    view !== null &&
    threadRef !== null &&
    view.threadRef.environmentId === threadRef.environmentId &&
    view.threadRef.threadId === threadRef.threadId
  );
}

function IconControl(props: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <SharedTooltipTrigger
      label={props.label}
      render={
        <Button
          type="button"
          size="icon-sm-pill"
          variant="ghost-muted"
          aria-label={props.label}
          onPointerDown={keepFocus}
          onClick={props.onClick}
          className="shrink-0"
        >
          {props.children}
        </Button>
      }
    />
  );
}

/** What auto read is doing and its listening controls; the headphones turn it off. */
function AutoReadPill(props: { view: AutoReadView; label?: string; onOpen?: () => void }) {
  const gt = useGT();
  const { view } = props;
  const status = {
    waiting: gt`Reads new replies`,
    reading: gt({ context: "auto read is speaking a message" })`Reading`,
    paused: gt({ context: "auto read" })`Paused`,
    recording: gt`Mic in use`,
    answering: gt`Waits for your reply`,
  }[view.status];
  const playing = view.status === "reading";

  return (
    <VoiceInputPill>
      <SharedTooltipTrigger
        label={gt`Stop reading replies aloud`}
        render={
          <Button
            type="button"
            size="icon-sm-pill"
            variant="ghost"
            aria-label={gt`Stop reading replies aloud`}
            aria-pressed
            onPointerDown={keepFocus}
            onClick={stopAutoRead}
            className="shrink-0"
          >
            <HeadphonesIcon />
          </Button>
        }
      />
      {props.label !== undefined ? (
        <button
          type="button"
          onClick={props.onOpen}
          className="min-w-0 max-w-40 shrink truncate text-sm font-medium text-foreground"
        >
          {props.label}
        </button>
      ) : null}
      <span
        role="status"
        className="flex min-w-0 shrink items-center gap-1.5 truncate pe-1 text-sm text-muted-foreground"
      >
        {playing && !view.audible ? <Spinner aria-hidden size="sm" tone="muted" /> : null}
        <span className="truncate">{status}</span>
        {view.waiting > 0 ? (
          <span className="shrink-0 tabular-nums">{gt`+${{ count: view.waiting }}`}</span>
        ) : null}
      </span>
      {view.canReplay ? (
        <IconControl label={gt`Read again`} onClick={() => controlAutoRead("replay")}>
          <RotateCcwIcon />
        </IconControl>
      ) : null}
      {playing ? (
        <IconControl
          label={gt({ context: "verb" })`Pause`}
          onClick={() => controlAutoRead("pause")}
        >
          <PauseIcon />
        </IconControl>
      ) : view.resumable && view.status !== "recording" ? (
        <IconControl label={gt({ context: "verb" })`Play`} onClick={() => controlAutoRead("play")}>
          <PlayIcon />
        </IconControl>
      ) : null}
      {view.canSkip ? (
        <IconControl label={gt`Skip to the next reply`} onClick={() => controlAutoRead("skip")}>
          <SkipForwardIcon />
        </IconControl>
      ) : null}
    </VoiceInputPill>
  );
}

/** Auto read in the reply box: the headphones while it is off here, its pill while it is on. */
export function ComposerAutoReadControl(props: { threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  const view = useAtomValue(autoReadAtom);
  const { threadRef } = props;
  if (!autoReadAvailable || threadRef === null) return null;
  if (view !== null && isThread(view, threadRef)) return <AutoReadPill view={view} />;
  const label = gt`Read replies aloud`;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          aria-pressed={false}
          onPointerDown={keepFocus}
          onClick={() => startAutoRead(threadRef)}
          className="shrink-0"
        >
          <HeadphonesIcon />
        </Button>
      }
    />
  );
}

/** Auto read's pill at the top of the window while its agent's thread is not the one on screen. */
export function GlobalAutoReadIndicator(props: {
  shownThreadRef: ScopedThreadRef | null;
  hidden?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const view = useAtomValue(autoReadAtom);
  const name = useAtomValue(autoReadAgentNameAtom);
  if (props.hidden || view === null || isThread(view, props.shownThreadRef)) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-90 flex justify-center px-4">
      <div className="pointer-events-auto max-w-full rounded-full bg-popover shadow-lg/5 [-webkit-app-region:no-drag]">
        <AutoReadPill
          view={view}
          label={name ?? gt`Untitled thread`}
          onOpen={() =>
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(view.threadRef),
            })
          }
        />
      </div>
    </div>
  );
}
