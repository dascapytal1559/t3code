import {
  agentMessageArriving,
  createAgentMessageTracker,
  finishedAgentMessages,
  performerOf,
  prepareSpokenText,
  toSpeakableText,
  type SpeechEngine,
} from "@t3tools/client-runtime/read-aloud/voice";
import type { EnvironmentThread } from "@t3tools/client-runtime/state/shell";
import { resolveThreadCardHeading } from "@t3tools/client-runtime/thread-card-heading";
import { rewriteEnvironmentMessageForListening } from "@t3tools/client-runtime/voice-input";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { isElectron } from "../env";
import { getClientSettings } from "../hooks/useSettings";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readAloudController } from "../speech/readAloud";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { watchVoiceRecording } from "../speech/voiceInputSession";
import { environmentProjects } from "../state/projects";
import { environmentThreadDetails, environmentThreadShells } from "../state/threads";
import {
  autoReadResumable,
  autoReadStatus,
  initialAutoReadState,
  reduceAutoRead,
  type AutoReadEffect,
  type AutoReadEvent,
  type AutoReadState,
  type AutoReadStatus,
} from "./autoReadMachine";
import {
  agentVoice,
  createAutoReadSpeech,
  environmentConnection,
  forgetVoiceStatus,
} from "./autoReadSpeech";

/** Read aloud mode is the desktop's: the browser tab has no way to tell a dictation app is recording. */
export const autoReadAvailable = isElectron;

export interface AutoReadReply {
  readonly id: string;
  /** Its length as spoken, in characters. */
  readonly length: number;
}

export interface AutoReadView {
  readonly threadRef: ScopedThreadRef;
  readonly status: AutoReadStatus;
  /** The replies from the cursor on, the one in hand first. */
  readonly replies: ReadonlyArray<AutoReadReply>;
  /** The reply in hand, being read or held; null while there is none. */
  readonly current: string | null;
  /** How far into the reply in hand the voice has got, as it last said. */
  readonly offset: number;
  /** The voice's pace in characters a second, as measured so far. */
  readonly pace: number;
  /** The agent is still writing a reply that will be read. */
  readonly writing: boolean;
  /** The dictation app recording, by name; null for T3 Code's own microphone, or none. */
  readonly dictatingApp: string | null;
  readonly resumable: boolean;
}

/** What read aloud mode is doing, or null while it is off. */
export const autoReadAtom = Atom.make<AutoReadView | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("web:auto-read"),
);

export type AutoReadControl = Extract<
  AutoReadEvent["type"],
  "pause" | "play" | "toggle" | "skip" | "replay"
>;

interface Session {
  readonly threadRef: ScopedThreadRef;
  state: AutoReadState;
  effects: Promise<void>;
  intake: Promise<void>;
  stopped: boolean;
  writing: boolean;
  dictatingApp: string | null;
  ownMicrophone: boolean;
  readonly dispose: () => void;
}

let active: Session | null = null;
let speech: { readonly engine: SpeechEngine; readonly audio: HTMLAudioElement } | null = null;

/** Characters a second: an ordinary voice until one has been measured, kept for the next session. */
let pace = 15;
let paceMark: {
  readonly utteranceId: string;
  readonly offset: number;
  readonly at: number;
} | null = null;

function measurePace(utteranceId: string, offset: number): void {
  const at = Date.now();
  if (paceMark === null || paceMark.utteranceId !== utteranceId || offset < paceMark.offset) {
    paceMark = { utteranceId, offset, at };
    return;
  }
  // Over a second or more, so one early word boundary cannot skew it.
  if (at - paceMark.at >= 1000 && offset > paceMark.offset) {
    pace = ((offset - paceMark.offset) * 1000) / (at - paceMark.at);
  }
}

function sameThread(left: ScopedThreadRef, right: ScopedThreadRef): boolean {
  return left.environmentId === right.environmentId && left.threadId === right.threadId;
}

/** The newest message the user sent the agent themselves, not one sent for them by a schedule. */
function newestUserMessage(thread: EnvironmentThread | null): string | null {
  const rows = thread?.projection.visibleTurnItems ?? [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const { item, visibility } = rows[index]!;
    if (visibility !== "local" || item.parentItemId !== null || item.type !== "user_message") {
      continue;
    }
    if (item.createdBy === "user" && item.scheduledTaskId === undefined) return item.messageId;
  }
  return null;
}

/** The name of the agent read aloud mode follows, as the sidebar shows it; null while it is off. */
export const autoReadAgentNameAtom = Atom.make((get) => {
  const view = get(autoReadAtom);
  if (view === null) return null;
  const thread = get(environmentThreadShells.threadShellAtom(view.threadRef));
  if (thread === null) return null;
  const project = get(
    environmentProjects.projectAtom({
      environmentId: thread.environmentId,
      projectId: thread.projectId,
    }),
  );
  return resolveThreadCardHeading({
    title: thread.title,
    agentName: project?.agentName,
    projectDisplayName: project?.title ?? null,
  }).heading;
}).pipe(Atom.withLabel("web:auto-read:agent-name"));

function spokenText(markdown: string, agent: ScopedThreadRef): Promise<string> {
  return prepareSpokenText(
    markdown,
    {
      // Rewording every long message is the phone's opt-in; a voice that performs cues still gets it.
      rewriteEnabled: () => false,
      performer: async () => performerOf(await agentVoice(agent)),
      rewriteConnection: () => environmentConnection(agent.environmentId, "spokenRewrite"),
      rewrite: async (prepared, text, voiceId, signal) =>
        (
          await runEnvironmentSpeech(
            rewriteEnvironmentMessageForListening(prepared, text, voiceId),
            { signal },
          )
        ).text,
    },
    m,
  );
}

function speechOutput() {
  if (speech === null) {
    const audio = new Audio();
    audio.preservesPitch = true;
    speech = { engine: createAutoReadSpeech(audio), audio };
    speech.engine.subscribe((event) => {
      if (event.type === "progress") {
        measurePace(event.id, event.offset);
        dispatch({ type: "speechProgress", utteranceId: event.id, offset: event.offset });
      } else if (event.type === "finished") {
        dispatch({ type: "speechFinished", utteranceId: event.id });
      } else if (!event.replaced) {
        dispatch({ type: "speechStopped", utteranceId: event.id });
      }
    });
  }
  return speech;
}

function sameReplies(left: ReadonlyArray<AutoReadReply>, right: ReadonlyArray<AutoReadReply>) {
  return (
    left.length === right.length &&
    left.every(
      (reply, index) => reply.id === right[index]!.id && reply.length === right[index]!.length,
    )
  );
}

function publish(session: Session): void {
  const { state, threadRef } = session;
  const previous = appAtomRegistry.get(autoReadAtom);
  const inHand = state.reader.kind === "idle" ? null : state.reader;
  const replies = [...(inHand === null ? [] : [inHand.message]), ...state.queue].map((message) => ({
    id: message.id,
    length: message.text.length,
  }));
  const view: AutoReadView = {
    threadRef,
    status: autoReadStatus(state),
    replies:
      previous !== null && sameReplies(previous.replies, replies) ? previous.replies : replies,
    current: inHand?.message.id ?? null,
    offset: inHand?.offset ?? 0,
    pace,
    writing: session.writing,
    dictatingApp: session.dictatingApp,
    resumable: autoReadResumable(state),
  };
  if (
    previous === null ||
    (Object.keys(view) as Array<keyof AutoReadView>).some((key) => view[key] !== previous[key])
  ) {
    appAtomRegistry.set(autoReadAtom, view);
  }
  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState =
      view.status === "reading" ? "playing" : view.resumable ? "paused" : "none";
    takePlayPause(view.status === "reading" || view.resumable);
  }
}

function dispatch(event: AutoReadEvent, session: Session | null = active): void {
  if (session === null || session !== active || session.stopped) return;
  const step = reduceAutoRead(session.state, event);
  session.state = step.state;
  publish(session);
  for (const effect of step.effects) {
    session.effects = session.effects.then(() => run(session, effect)).catch(() => {});
  }
}

async function run(session: Session, effect: AutoReadEffect): Promise<void> {
  if (session.stopped) return;
  const { engine } = speechOutput();
  if (effect.type === "stopSpeech") return engine.stop();
  // One voice at a time: reading on stops a reply read aloud by its own button.
  const other = readAloudController.getSnapshot().status;
  if (other === "loading" || other === "playing") readAloudController.stop();
  try {
    await engine.speak({
      id: effect.utteranceId,
      text: effect.text,
      environmentId: session.threadRef.environmentId,
      agent: session.threadRef,
    });
  } catch {
    // A message that cannot be spoken must not hold up the ones behind it.
    dispatch({ type: "speechFinished", utteranceId: effect.utteranceId }, session);
  }
}

/** Queues a message in arrival order, however long its rewording for the ear takes. */
function receive(session: Session, markdown: string, id: string): void {
  const text = spokenText(markdown, session.threadRef);
  session.intake = session.intake.then(async () => {
    const spoken = await text;
    if (spoken.trim().length > 0) {
      dispatch({ type: "message", message: { id, text: spoken } }, session);
    }
  });
}

const MEDIA_ACTIONS = {
  nexttrack: "skip",
  previoustrack: "replay",
} as const satisfies Partial<Record<MediaSessionAction, AutoReadControl>>;
const PLAY_PAUSE = ["play", "pause"] as const satisfies ReadonlyArray<MediaSessionAction>;
let playPauseTaken = false;

/**
 * Play and pause are read aloud mode's only while it reads or holds a reply, so otherwise they
 * reach a reply read aloud by its own button. macOS picks play or pause from what it believes is
 * playing, so both act as one press.
 */
function takePlayPause(take: boolean): void {
  if (!("mediaSession" in navigator) || take === playPauseTaken) return;
  playPauseTaken = take;
  for (const action of PLAY_PAUSE) {
    navigator.mediaSession.setActionHandler(
      action,
      take ? () => dispatch({ type: "toggle" }) : null,
    );
  }
}

/** The Mac's media keys and AirPods presses, through the Media Session of the audio element. */
function followMediaKeys(): () => void {
  if (!("mediaSession" in navigator)) return () => {};
  const session = navigator.mediaSession;
  const unsubscribe = appAtomRegistry.subscribe(
    autoReadAgentNameAtom,
    (title) => {
      session.metadata = new MediaMetadata({ title: title ?? "", artist: "T3 Code" });
    },
    { immediate: true },
  );
  for (const [action, control] of Object.entries(MEDIA_ACTIONS)) {
    session.setActionHandler(action as MediaSessionAction, () => dispatch({ type: control }));
  }
  return () => {
    unsubscribe();
    takePlayPause(false);
    for (const action of Object.keys(MEDIA_ACTIONS)) {
      session.setActionHandler(action as MediaSessionAction, null);
    }
    session.metadata = null;
    session.playbackState = "none";
  };
}

/** Holds the voice while the user dictates, in a dictation app the desktop names or in T3 Code. */
function followDictation(session: Session): () => void {
  const update = () =>
    dispatch(
      { type: "microphone", recording: session.dictatingApp !== null || session.ownMicrophone },
      session,
    );
  const unsubscribes = [
    watchVoiceRecording((recording) => {
      session.ownMicrophone = recording;
      update();
    }),
  ];
  const dictation = window.desktopBridge?.dictationActivity;
  if (dictation) {
    unsubscribes.push(
      dictation.onChange((app) => {
        session.dictatingApp = app;
        update();
      }),
    );
    void dictation
      .watch(true)
      .then((app) => {
        if (app === null) return;
        session.dictatingApp = app;
        update();
      })
      .catch(() => {});
    unsubscribes.push(() => void dictation.watch(false).catch(() => {}));
  }
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

/** A reply read aloud by its own button pauses read aloud mode, so two voices never play. */
function followOtherReading(session: Session): () => void {
  let reading = false;
  return readAloudController.subscribe(() => {
    const { status } = readAloudController.getSnapshot();
    const now = status === "loading" || status === "playing";
    if (now && !reading) dispatch({ type: "pause" }, session);
    reading = now;
  });
}

/** Whether a reply still arriving will be read once it has. */
function willReadArriving(thread: EnvironmentThread | null): boolean {
  const arriving = agentMessageArriving(thread);
  return arriving !== null && (arriving.asked || getClientSettings().readAloudWakeUps);
}

/**
 * Turns read aloud mode on: the cursor goes after the agent's last finished message, and every
 * message after it is read, whether or not its thread is on screen. On another agent, it moves here.
 */
export function startAutoRead(threadRef: ScopedThreadRef): void {
  if (!autoReadAvailable) return;
  if (active && sameThread(active.threadRef, threadRef)) return;
  stopAutoRead();
  forgetVoiceStatus();
  const threadAtom = environmentThreadDetails.threadAtom(threadRef);
  const tracker = createAgentMessageTracker();
  const thread = appAtomRegistry.get(threadAtom);
  const latest = tracker.next(thread).latest;
  // Undefined until the thread has loaded, so its history never counts as just sent.
  let lastSent = thread === null ? undefined : newestUserMessage(thread);
  const subscriptions: Array<() => void> = [];
  const session: Session = {
    threadRef,
    state: initialAutoReadState(
      latest && { id: latest.id, text: toSpeakableText(latest.markdown, m) },
    ),
    effects: Promise.resolve(),
    intake: Promise.resolve(),
    stopped: false,
    writing: willReadArriving(thread),
    dictatingApp: null,
    ownMicrophone: false,
    dispose: () => {
      for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
    },
  };
  active = session;
  speechOutput();
  subscriptions.push(
    // Held open so the agent's messages keep arriving with its thread off screen.
    appAtomRegistry.subscribe(threadAtom, (next) => {
      if (next !== null) {
        const sent = newestUserMessage(next);
        if (lastSent !== undefined && sent !== lastSent) dispatch({ type: "userMessage" }, session);
        lastSent = sent;
      }
      for (const message of tracker.next(next).fresh) {
        // What the agent says after an automatic wake-up was not asked for aloud.
        if (message.asked || getClientSettings().readAloudWakeUps) {
          receive(session, message.markdown, message.id);
        }
      }
      const writing = willReadArriving(next);
      if (writing !== session.writing) {
        session.writing = writing;
        publish(session);
      }
    }),
    followDictation(session),
    followOtherReading(session),
  );
  publish(session);
  subscriptions.push(followMediaKeys());
}

const READ_FROM_PREPARED_AHEAD = 2;
let readFromRequest = 0;

/**
 * "Read aloud" on one of the agent's messages: read aloud mode moves its cursor there, stopping
 * whatever it was reading, then reads that message and each one after it.
 */
export function readAloudFrom(threadRef: ScopedThreadRef, messageId: string): void {
  if (!autoReadAvailable) return;
  startAutoRead(threadRef);
  const session = active;
  if (session === null) return;
  const messages = finishedAgentMessages(
    appAtomRegistry.get(environmentThreadDetails.threadAtom(threadRef)),
  );
  const index = messages.findIndex((message) => message.id === messageId);
  if (index === -1) return;
  const wakeUps = getClientSettings().readAloudWakeUps;
  const chosen = [
    messages[index]!,
    ...messages.slice(index + 1).filter((message) => message.asked || wakeUps),
  ];
  // Preparing a reply can be a paid rewrite: two at a time, and none once a newer request moves on.
  const request = ++readFromRequest;
  const prepared = chosen
    .slice(0, READ_FROM_PREPARED_AHEAD)
    .map((message) => spokenText(message.markdown, threadRef));
  session.intake = session.intake.then(async () => {
    let moved = false;
    for (const [position, { id }] of chosen.entries()) {
      const spoken = await prepared[position]!;
      if (session.stopped || request !== readFromRequest) return;
      const ahead = chosen[position + READ_FROM_PREPARED_AHEAD];
      if (ahead !== undefined) prepared.push(spokenText(ahead.markdown, threadRef));
      if (spoken.trim().length === 0) continue;
      const message = { id, text: spoken };
      dispatch(moved ? { type: "message", message } : { type: "readFrom", message }, session);
      moved = true;
    }
  });
}

export function stopAutoRead(): void {
  const session = active;
  if (session === null) return;
  active = null;
  session.stopped = true;
  session.dispose();
  void speech?.engine.stop().catch(() => {});
  appAtomRegistry.set(autoReadAtom, null);
}

/** Whether read aloud mode follows this thread, for menus; null where it is not offered. */
export function readAutoReadFollows(threadRef: ScopedThreadRef): boolean | null {
  if (!autoReadAvailable) return null;
  return active !== null && sameThread(active.threadRef, threadRef);
}

export function controlAutoRead(control: AutoReadControl): void {
  dispatch({ type: control });
}
