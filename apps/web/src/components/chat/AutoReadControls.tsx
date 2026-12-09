import { useAtomValue } from "@effect/atom-react";
import {
  groupVoicesByAccent,
  projectVoice,
  type VoiceAccent,
} from "@t3tools/client-runtime/read-aloud/voice";
import type { EnvironmentSpeechSynthesisStatus, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PauseIcon, PlayIcon, SkipForwardIcon, SpeechIcon, Volume2Icon, XIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore, type PointerEvent } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import {
  autoReadAgentNameAtom,
  autoReadAtom,
  autoReadAvailable,
  controlAutoRead,
  startAutoRead,
  stopAutoRead,
  type AutoReadView,
} from "~/readAloud/autoReadStore";
import { environmentVoices } from "~/readAloud/autoReadSpeech";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { environmentThreadShells } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { composerControlSurfaceClassName } from "./ComposerSurface";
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

// The card stands in for the top-of-window pill wherever a thread shows one.
let presentedFloats = 0;
const floatListeners = new Set<() => void>();

function presentFloat(): () => void {
  presentedFloats += 1;
  for (const listener of floatListeners) listener();
  return () => {
    presentedFloats -= 1;
    for (const listener of floatListeners) listener();
  };
}

function subscribeFloats(listener: () => void): () => void {
  floatListeners.add(listener);
  return () => floatListeners.delete(listener);
}

export function useReadAloudFloatShown(): boolean {
  return useSyncExternalStore(subscribeFloats, () => presentedFloats > 0);
}

function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Where the voice last said it was in the reply in hand; the fill steps with its reports only. */
function readPosition(view: AutoReadView): number {
  return Math.min(view.replies[0]?.length ?? 0, view.offset);
}

const DASHES = "reply-dashes";
const MOVE = "duration-300 ease-drawer motion-reduce:transition-none";

/** One bar per reply from the cursor on, the longest filling the space; past three, a count. */
function ReplyBars(props: { view: AutoReadView; position: number }) {
  const gt = useGT();
  const { view } = props;
  const overflow = view.replies.length + (view.writing ? 1 : 0) > 3;
  const shown = overflow ? view.replies.slice(0, 2) : view.replies;
  const writingRow = view.writing && !overflow;
  const rows = shown.length + (writingRow ? 1 : 0);
  const tops = overflow || rows === 3 ? [0, 8, 16] : rows === 2 ? [4, 12] : [6];
  const single = rows === 1;
  const longest = Math.max(1, ...shown.map((reply) => reply.length));
  const reading = view.status === "reading";

  return (
    <div className="relative h-5 w-16">
      {shown.map((reply, index) => {
        const current = index === 0 && view.current === reply.id;
        const progress = current ? props.position / Math.max(1, reply.length) : 0;
        return (
          <span
            key={reply.id}
            className={cn(
              "absolute left-0 overflow-hidden transition-[top,width,height,border-radius,background-color,opacity] starting:opacity-0",
              MOVE,
              single ? "h-2 rounded-sm" : "h-1 rounded-xs",
              current ? "bg-muted-foreground/22" : "bg-muted-foreground/50",
            )}
            style={{ top: tops[index], width: Math.max(8, (64 * reply.length) / longest) }}
          >
            {current ? (
              <span
                className={cn(
                  "block h-full origin-left transition-[background-color] duration-250 motion-reduce:transition-none",
                  reading ? "bg-primary" : "bg-muted-foreground",
                )}
                style={{ transform: `scaleX(${Math.min(1, progress)})` }}
              />
            ) : null}
          </span>
        );
      })}
      {writingRow ? (
        <span
          className={cn(
            "absolute left-0 h-1 w-5 rounded-xs opacity-65 transition-[top]",
            MOVE,
            DASHES,
          )}
          style={{ top: tops[rows - 1] }}
        />
      ) : null}
      {overflow ? (
        <span className="absolute top-3 left-0 flex h-3 items-center font-mono text-3xs/3 text-muted-foreground opacity-65">
          {gt`+${{ count: view.replies.length - 2 }}`}
          {view.writing ? <span className={cn("ms-1 h-1 w-3 rounded-xs", DASHES)} /> : null}
        </span>
      ) : null}
    </div>
  );
}

function CardButton(props: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      size="icon-sm-pill"
      variant="ghost"
      aria-label={props.label}
      data-pressed={props.pressed ? "" : undefined}
      onPointerDown={keepFocus}
      onClick={props.onClick}
      className="shrink-0"
    >
      {props.children}
    </Button>
  );
}

/** The voice an agent's replies are read in, saved on its environment for every client. */
function VoiceMenu(props: { agent: ScopedThreadRef; name: string | null }) {
  const gt = useGT();
  const { agent } = props;
  const [status, setStatus] = useState<EnvironmentSpeechSynthesisStatus | null | undefined>();
  const saved = useAtomValue(environmentPresentations.presentationAtom(agent.environmentId))
    ?.serverConfig?.settings.readAloudAgentVoices[agent.threadId];
  const projectId = useAtomValue(environmentThreadShells.threadShellAtom(agent))?.projectId;
  const canChoose = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(agent.environmentId),
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "read aloud voice update",
  });
  const voices = status?.voices ?? [];
  // A saved voice the environment no longer offers reads as unset, as `agentVoiceId` treats it.
  const chosen = voices.some((voice) => voice.id === saved) ? saved : undefined;
  const ofProject = projectVoice(voices, projectId);
  const unsetReads = voices.find((voice) => voice.id === (ofProject ?? status?.defaultVoiceId));
  const accentTitle = (accent: VoiceAccent | null) => {
    switch (accent) {
      case "en-gb":
        return gt`British`;
      case "en-us":
        return gt`American`;
      case "en-au":
        return gt`Australian`;
      case "character":
        return gt({ context: "storybook character voices" })`Characters`;
      case null:
        return gt`Other voices`;
    }
  };
  const choose = (value: string) =>
    void updateSettings({
      environmentId: agent.environmentId,
      input: {
        patch: { readAloudAgentVoices: { [agent.threadId]: value === UNSET ? null : value } },
      },
    });
  const label = gt({ context: "the voice replies are read aloud in" })`Voice`;

  return (
    <Menu
      onOpenChange={(open) => {
        if (open) void environmentVoices(agent.environmentId).then(setStatus);
      }}
    >
      <MenuTrigger
        render={
          <Button
            type="button"
            size="icon-sm-pill"
            variant="ghost"
            aria-label={label}
            className="shrink-0"
          />
        }
      >
        <SpeechIcon />
      </MenuTrigger>
      <MenuPopup side="top" align="start" className="max-h-96">
        {status === undefined ? (
          <MenuItem disabled>{gt`Checking…`}</MenuItem>
        ) : status === null ? (
          <MenuItem disabled>{gt`No voices to choose from right now`}</MenuItem>
        ) : (
          <MenuRadioGroup value={chosen ?? UNSET} onValueChange={choose}>
            <MenuGroup>
              <MenuGroupLabel>
                {gt`Voice for ${{ agent: props.name ?? gt`this agent` }}`}
              </MenuGroupLabel>
              <MenuRadioItem value={UNSET} closeOnClick disabled={!canChoose}>
                <span className="flex items-center">
                  {ofProject ? gt`Project's voice` : gt({ context: "voice" })`Default`}
                  <MenuItemDetail>{unsetReads?.name}</MenuItemDetail>
                  <MenuRadioItemIndicator className="ms-3" />
                </span>
              </MenuRadioItem>
            </MenuGroup>
            {groupVoicesByAccent(voices, status.defaultVoiceId).map((group) => (
              <MenuGroup key={group.accent ?? "other"}>
                <MenuGroupLabel>{accentTitle(group.accent)}</MenuGroupLabel>
                {group.voices.map((voice) => (
                  <MenuRadioItem key={voice.id} value={voice.id} closeOnClick disabled={!canChoose}>
                    <span className="flex items-center gap-3">
                      {voice.name}
                      <MenuRadioItemIndicator className="ms-auto" />
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            ))}
          </MenuRadioGroup>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** The value of the voice menu's first row: no voice saved, so the project's or the default. */
const UNSET = "";

/**
 * Read aloud mode's control, on the reply box at its left edge, where the agent speaks. It is drawn
 * in the box's own flat surface so it reads as part of the composer.
 */
function ReadAloudCard(props: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const view = useAtomValue(autoReadAtom);
  const name = useAtomValue(autoReadAgentNameAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this card so the top-of-window pill steps aside while it shows
  useEffect(presentFloat, []);
  const bars = view !== null && view.replies.length > 0;
  const position = bars ? readPosition(view) : 0;

  const words = (() => {
    if (view === null) return gt`Read replies aloud`;
    const heading = isThread(view, props.threadRef) ? null : (name ?? gt`Untitled thread`);
    let state: string;
    if (!bars) state = gt`Reads new replies`;
    else if (view.status === "recording") {
      state = view.dictatingApp
        ? gt`${{ app: view.dictatingApp }} recording`
        : gt({ context: "the user is dictating" })`Dictating`;
    } else {
      const inHand = view.current === null ? 0 : 1;
      const remaining =
        (inHand ? view.replies[0]!.length - position : 0) +
        view.replies.slice(inHand).reduce((sum, reply) => sum + reply.length, 0);
      const more = view.replies.length - inHand;
      state = [
        view.status === "paused" ? gt({ context: "read aloud mode" })`Paused` : null,
        gt`${{ time: formatClock(remaining / view.pace) }} left`,
        more > 0 ? gt`${{ count: more }} more` : null,
      ]
        .filter((part) => part !== null)
        .join(" · ");
    }
    return heading === null ? state : `${heading} · ${state}`;
  })();

  const exit = gt`Exit read aloud mode`;
  // Shown on hover or focus, and kept while the voice menu is open.
  const shown =
    "group-hover/float:delay-0 group-focus-within/float:delay-0 group-has-data-popup-open/float:delay-0";
  const open = cn("delay-200", shown);

  return (
    <div className="group/float pointer-events-auto relative" data-read-aloud-float="">
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute bottom-full left-0 mb-3 whitespace-nowrap rounded-lg border bg-popover px-3 py-1 text-popover-foreground text-xs/4 opacity-0 shadow-md/5 transition-opacity duration-200 group-hover/float:opacity-100 group-focus-within/float:opacity-100 group-has-data-popup-open/float:opacity-0 motion-reduce:transition-none",
          open,
        )}
      >
        {words}
      </span>
      {view === null ? (
        <div className={composerControlSurfaceClassName("flex size-9 items-center justify-center")}>
          <CardButton label={gt`Read replies aloud`} onClick={() => startAutoRead(props.threadRef)}>
            <Volume2Icon />
          </CardButton>
        </div>
      ) : (
        <div
          role="group"
          aria-label={gt`Read aloud mode`}
          className={composerControlSurfaceClassName(
            cn(
              "flex h-9 items-center pe-0.75 transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none",
              bars ? "ps-2.75" : "ps-0.75",
            ),
          )}
        >
          {bars ? (
            <>
              {/* A click on the bars pauses or plays, as Pause does; Pause is the way in for keys. */}
              <div
                aria-hidden
                className="me-3 cursor-pointer"
                onClick={() => controlAutoRead("toggle")}
              >
                <ReplyBars view={view} position={position} />
              </div>
              {view.resumable ? (
                <CardButton
                  label={gt({ context: "verb" })`Play`}
                  pressed
                  onClick={() => controlAutoRead("play")}
                >
                  <PlayIcon />
                </CardButton>
              ) : (
                <CardButton
                  label={gt({ context: "verb" })`Pause`}
                  onClick={() => controlAutoRead("pause")}
                >
                  <PauseIcon />
                </CardButton>
              )}
            </>
          ) : (
            <CardButton label={exit} onClick={stopAutoRead}>
              <Volume2Icon className="text-primary">
                <path
                  d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"
                  fill="currentColor"
                />
              </Volume2Icon>
            </CardButton>
          )}
          <div
            className={cn(
              "grid grid-cols-[0fr] transition-[grid-template-columns] group-hover/float:grid-cols-[1fr] group-focus-within/float:grid-cols-[1fr] group-has-data-popup-open/float:grid-cols-[1fr]",
              MOVE,
              open,
            )}
          >
            <div
              className={cn(
                "flex min-w-0 -translate-x-1 gap-1 overflow-hidden ps-1 opacity-0 transition-[opacity,translate] group-hover/float:translate-x-0 group-hover/float:opacity-100 group-focus-within/float:translate-x-0 group-focus-within/float:opacity-100 group-has-data-popup-open/float:translate-x-0 group-has-data-popup-open/float:opacity-100",
                MOVE,
                open,
              )}
            >
              {bars ? (
                <CardButton
                  label={gt`Skip to the next reply`}
                  onClick={() => controlAutoRead("skip")}
                >
                  <SkipForwardIcon />
                </CardButton>
              ) : null}
              <VoiceMenu agent={view.threadRef} name={name} />
              {bars ? (
                <CardButton label={exit} onClick={stopAutoRead}>
                  <XIcon />
                </CardButton>
              ) : null}
            </div>
          </div>
          {view.status === "recording" ? (
            <span
              aria-hidden
              className="absolute -top-1 -left-1 size-3 rounded-full border-2 border-background bg-destructive"
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * Read aloud mode's card for a thread's reply box: off, waiting, or the replies it will read.
 * It sits on the reply box while nothing but the Stash tab is on its top edge, and above
 * anything else there: a notice, a question, a crew approval.
 */
export function ReadAloudFloat(props: { threadRef: ScopedThreadRef }) {
  if (!autoReadAvailable) return null;
  return (
    <div
      ref={easeCardMoves}
      className={cn(
        "pointer-events-none relative z-20 mx-auto mb-2 flex w-full max-w-(--chat-content-max-width) transition-[translate] duration-160 ease-drawer motion-reduce:transition-none",
        // Tucked when the reply box is the stack's first visible child and no banner but Stash is
        // attached to it. Any other layout, including a screen without the reply box, keeps mb-2.
        "[&:has(+[data-chat-composer-stack]>div>:not(:not([hidden])~*)>[data-slot=composer-shell])]:[&:not(:has(+[data-chat-composer-stack]_[data-composer-banner-surface=attached]:not([data-composer-shoulder-tab])))]:mb-[calc(--spacing(1)_-_var(--read-aloud-stash-row,0px))]",
        // Stash's row, which the tucked card shares: ComposerBanner.Root's comfortable padding
        // (2 × 1.25) plus its icon column (7, or 6 from sm).
        "[&:has(+[data-chat-composer-stack]_[data-composer-shoulder-tab])]:[--read-aloud-stash-row:--spacing(9.5)] sm:[&:has(+[data-chat-composer-stack]_[data-composer-shoulder-tab])]:[--read-aloud-stash-row:--spacing(8.5)]",
      )}
    >
      <ReadAloudCard threadRef={props.threadRef} />
    </div>
  );
}

/** The y of a translate as computed now, mid-slide included. */
function shownShift(element: HTMLElement): number {
  const [, y] = getComputedStyle(element).translate.split(" ");
  return y === undefined ? 0 : Number.parseFloat(y);
}

/**
 * The card's place is the CSS above; this only eases a move made by something coming or going
 * between the card and the reply box. Under the pointer the card holds where it was drawn, so a
 * click meant for it cannot land on what arrived; otherwise, and once the pointer leaves, it
 * slides to its place. A move with the reply box itself, as it grows while typing, stays instant.
 */
function easeCardMoves(wrapper: HTMLDivElement): () => void {
  const replyBoxTop = () => {
    const stack = wrapper.nextElementSibling;
    const surface = stack?.querySelector('[data-chat-composer-main-surface="true"]') ?? stack;
    return surface?.getBoundingClientRect().top ?? 0;
  };
  let placed = wrapper.getBoundingClientRect().bottom;
  let gap = replyBoxTop() - placed;
  let hovered = false;
  const draw = (shift: number, slide: boolean) => {
    wrapper.style.transition = slide ? "" : "none";
    wrapper.style.translate = shift === 0 ? "" : `0 ${shift}px`;
  };
  const sync = () => {
    const shift = shownShift(wrapper);
    const bottom = wrapper.getBoundingClientRect().bottom - shift;
    const nextGap = replyBoxTop() - bottom;
    const from = shift - (bottom - placed);
    const between = Math.abs(nextGap - gap) >= 0.5;
    placed = bottom;
    gap = nextGap;
    if (!between) return;
    const held = Math.abs(from) < 0.5 ? 0 : from;
    draw(held, false);
    if (hovered || held === 0) return;
    wrapper.getBoundingClientRect();
    draw(0, true);
  };
  const enter = () => {
    hovered = true;
  };
  const leave = (event: globalThis.PointerEvent) => {
    // Chromium fires this before the resize callback when a layout change moves the card off a
    // resting pointer, so settle the layout first, then ask whether the pointer is still on it.
    sync();
    const card = wrapper.firstElementChild?.getBoundingClientRect();
    hovered =
      card !== undefined &&
      event.clientX >= card.left &&
      event.clientX <= card.right &&
      event.clientY >= card.top &&
      event.clientY <= card.bottom;
    if (!hovered && shownShift(wrapper) !== 0) draw(0, true);
  };
  const stopObserving = observeResize(wrapper.parentElement ?? wrapper, sync);
  wrapper.addEventListener("pointerenter", enter);
  wrapper.addEventListener("pointerleave", leave);
  return () => {
    stopObserving();
    wrapper.removeEventListener("pointerenter", enter);
    wrapper.removeEventListener("pointerleave", leave);
  };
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

/** Read aloud mode at the top of the window, for pages with no reply box such as Settings. */
export function GlobalAutoReadIndicator(props: { hidden?: boolean }) {
  const gt = useGT();
  const navigate = useNavigate();
  const view = useAtomValue(autoReadAtom);
  const name = useAtomValue(autoReadAgentNameAtom);
  if (props.hidden || view === null) return null;
  const more = view.replies.length - (view.current === null ? 0 : 1);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-90 flex justify-center px-4">
      <div className="pointer-events-auto max-w-full rounded-full bg-popover shadow-lg/5 [-webkit-app-region:no-drag]">
        <VoiceInputPill>
          <SharedTooltipTrigger
            label={gt`Exit read aloud mode`}
            render={
              <Button
                type="button"
                size="icon-sm-pill"
                variant="ghost"
                aria-label={gt`Exit read aloud mode`}
                aria-pressed
                onPointerDown={keepFocus}
                onClick={stopAutoRead}
                className="shrink-0"
              >
                <Volume2Icon />
              </Button>
            }
          />
          <button
            type="button"
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(view.threadRef),
              })
            }
            className="min-w-0 max-w-40 shrink truncate text-sm font-medium text-foreground last:pe-2.5"
          >
            {name ?? gt`Untitled thread`}
          </button>
          {more > 0 ? (
            <span className="shrink-0 pe-1 text-sm text-muted-foreground tabular-nums last:pe-2.5">
              {gt`+${{ count: more }}`}
            </span>
          ) : null}
          {view.resumable ? (
            <IconControl
              label={gt({ context: "verb" })`Play`}
              onClick={() => controlAutoRead("play")}
            >
              <PlayIcon />
            </IconControl>
          ) : view.current !== null ? (
            <IconControl
              label={gt({ context: "verb" })`Pause`}
              onClick={() => controlAutoRead("pause")}
            >
              <PauseIcon />
            </IconControl>
          ) : null}
          {view.current !== null ? (
            <IconControl label={gt`Skip to the next reply`} onClick={() => controlAutoRead("skip")}>
              <SkipForwardIcon />
            </IconControl>
          ) : null}
        </VoiceInputPill>
      </div>
    </div>
  );
}
