import {
  createAgentMessageTracker,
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
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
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

/** Auto read is the desktop's: the browser tab has no way to tell a dictation app is recording. */
export const autoReadAvailable = isElectron;

export interface AutoReadView {
  readonly threadRef: ScopedThreadRef;
  readonly status: AutoReadStatus;
  /** The message being read can be heard; false while its first words are on their way. */
  readonly audible: boolean;
  /** Messages waiting behind the one in hand. */
  readonly waiting: number;
  readonly canSkip: boolean;
  readonly canReplay: boolean;
  readonly resumable: boolean;
}

/** What auto read is doing, or null while it is off. */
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
  readonly dispose: () => void;
}

let active: Session | null = null;
let speech: { readonly engine: SpeechEngine; readonly audio: HTMLAudioElement } | null = null;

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

/** The name of the agent auto read follows, as the sidebar shows it; null while it is off. */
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
      performer: async () => {
        const voice = await agentVoice(agent);
        return voice.cues.length > 0 && voice.id !== undefined ? voice.id : null;
      },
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

function publish(session: Session): void {
  const { state, threadRef } = session;
  const view: AutoReadView = {
    threadRef,
    status: autoReadStatus(state),
    audible: state.reader.kind === "speaking" && state.reader.begun,
    waiting: state.queue.length,
    canSkip: state.reader.kind !== "idle",
    canReplay: !state.recording && (state.reader.kind !== "idle" || state.lastRead !== null),
    resumable: autoReadResumable(state),
  };
  const previous = appAtomRegistry.get(autoReadAtom);
  if (
    previous === null ||
    (Object.keys(view) as Array<keyof AutoReadView>).some((key) => view[key] !== previous[key])
  ) {
    appAtomRegistry.set(autoReadAtom, view);
  }
  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState =
      view.status === "reading" ? "playing" : view.resumable ? "paused" : "none";
  }
}

function dispatch(event: AutoReadEvent): void {
  const session = active;
  if (session === null || session.stopped) return;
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
  try {
    await engine.speak({
      id: effect.utteranceId,
      text: effect.text,
      environmentId: session.threadRef.environmentId,
      agent: session.threadRef,
    });
  } catch {
    // A message that cannot be spoken must not hold up the ones behind it.
    dispatch({ type: "speechFinished", utteranceId: effect.utteranceId });
  }
}

/** Queues a message in arrival order, however long its rewording for the ear takes. */
function receive(session: Session, markdown: string, id: string): void {
  const text = spokenText(markdown, session.threadRef);
  session.intake = session.intake.then(async () => {
    const spoken = await text;
    if (spoken.trim().length > 0) dispatch({ type: "message", message: { id, text: spoken } });
  });
}

// macOS picks play or pause from what it believes is playing, so both act as one press.
const MEDIA_ACTIONS = {
  play: "toggle",
  pause: "toggle",
  nexttrack: "skip",
  previoustrack: "replay",
} as const satisfies Partial<Record<MediaSessionAction, AutoReadControl>>;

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
    for (const action of Object.keys(MEDIA_ACTIONS)) {
      session.setActionHandler(action as MediaSessionAction, null);
    }
    session.metadata = null;
    session.playbackState = "none";
  };
}

/** Whether a microphone on the Mac records, as the desktop app tells it. */
function followMicrophone(): () => void {
  const microphone = window.desktopBridge?.microphoneActivity;
  if (!microphone) return () => {};
  const unsubscribe = microphone.onChange((recording) =>
    dispatch({ type: "microphone", recording }),
  );
  void microphone
    .watch(true)
    .then((recording) => {
      if (recording !== null) dispatch({ type: "microphone", recording });
    })
    .catch(() => {});
  return () => {
    unsubscribe();
    void microphone.watch(false).catch(() => {});
  };
}

/**
 * Reads the agent's new messages aloud from now on, whether or not its thread is on screen.
 * Nothing already in the thread is read unasked. On another agent, it moves here.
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
        if (lastSent !== undefined && sent !== lastSent) dispatch({ type: "userMessage" });
        lastSent = sent;
      }
      for (const message of tracker.next(next).fresh) {
        // What the agent says after an automatic wake-up was not asked for aloud.
        if (message.asked || getClientSettings().readAloudWakeUps) {
          receive(session, message.markdown, message.id);
        }
      }
    }),
    followMicrophone(),
  );
  publish(session);
  subscriptions.push(followMediaKeys());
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

/** Whether auto read follows this thread, for menus; null where auto read is not offered. */
export function readAutoReadFollows(threadRef: ScopedThreadRef): boolean | null {
  if (!autoReadAvailable) return null;
  return active !== null && sameThread(active.threadRef, threadRef);
}

export function controlAutoRead(control: AutoReadControl): void {
  dispatch({ type: control });
}
