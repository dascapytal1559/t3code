import { rewriteEnvironmentMessageForListening } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { requestRecordingPermissionsAsync } from "expo-audio";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { File } from "expo-file-system";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import {
  acquireAudioSession,
  isAudioSessionOwner,
  releaseAudioSession,
} from "../../lib/audioSession";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { voiceModeNative } from "../../native/voiceMode";
import { readPendingCite } from "../../state/pending-cite";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import {
  composerDraftsAtom,
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../../state/use-composer-drafts";
import { localVoiceTranscriberAtom } from "../voice-input/VoiceInputProvider";
import { runSpeech, voiceRouteAtom } from "../voice-input/voiceDestination";
import { addPendingCiteToDraft } from "../threads/citeDraft";
import { voiceModeActionButtonWindow } from "./actionButtonWindow";
import { createAgentMessageTracker } from "./agentMessages";
import { createReplyRecorder, voiceModeMicrophone } from "./replyRecorder";
import { toSpeakableText } from "./speakableText";
import { environmentVoiceFor, readAloudPreferences, speechEngine } from "./activeSpeechEngine";
import { sendVoiceReply } from "./sendVoiceReply";
import { prepareSpokenText } from "./spokenText";
import { voiceModeAtom } from "./voiceModeAtom";
import { VOICE_MODE_DIAGNOSTICS } from "./voiceModeDiagnostics";
import { VOICE_MODE_STATUS_LABEL } from "./voiceModeLabels";
import {
  VoiceModeSession,
  type VoiceModeAudio,
  type VoiceModeSignal,
  type VoiceModeView,
  withMutableCues,
} from "./voiceModeSession";

/** False on Android and on iOS builds made before voice mode: nothing here can speak. */
export const readAloudSupported = voiceModeNative !== null && speechEngine !== null;

/** The threads on screen that voice mode could start on. */
export const voiceModeHostsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:voice-mode:hosts"),
);

/** The agent's thread voice mode is starting on, or moving to, until it runs there. */
export const voiceModeStartingAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:voice-mode:starting"),
);

export type ReadAloudPhase = "preparing" | "speaking";

const readAloudAtom = Atom.make<{
  readonly id: string;
  readonly phase: ReadAloudPhase;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("mobile:read-aloud"));

/** What the Read aloud button of one message shows. Each button follows only its own message. */
export const readAloudPhaseAtom = Atom.family((messageId: string) =>
  Atom.make((get): ReadAloudPhase | null => {
    const reading = get(readAloudAtom);
    return reading?.id === messageId ? reading.phase : null;
  }),
);

interface VoiceModeHost {
  readonly threadRef: ScopedThreadRef;
  /** The reply box's draft. */
  readonly draftKey: string;
  /** An agent's thread, which voice mode moves to when it is opened. */
  readonly agent: boolean;
  /** Called as a spoken reply starts, so its words land in the reply box and nowhere else. */
  readonly openReplyBox: () => void;
  /** Sends the reply box as the composer's send button would; false when nothing went out. */
  readonly send: () => Promise<boolean>;
}

const hosts = new Map<string, VoiceModeHost>();
let active: {
  readonly threadKey: string;
  readonly threadRef: ScopedThreadRef;
  readonly session: VoiceModeSession;
  readonly dispose: () => void;
} | null = null;
/** Voice mode's sound, from start to End; a move to another agent keeps it. */
let audio: VoiceModeAudio | null = null;
let starting = false;
/** Counts Ends, so a start or a move between agents under way when End came gives up. */
let ends = 0;
/** An agent voice mode was asked to move to while it was starting on another. */
let wanted: ScopedThreadRef | null = null;
/** A message asked for by its button while voice mode prepares it. */
let requested: string | null = null;

function spokenText(markdown: string, agent: ScopedThreadRef): Promise<string> {
  const { environmentId } = agent;
  return prepareSpokenText(markdown, {
    rewriteEnabled: () => readAloudPreferences().readAloudRewrite === true,
    performer: async () => {
      const voice = await environmentVoiceFor(environmentId, agent);
      return voice.cues.length > 0 && voice.id !== undefined ? voice.id : null;
    },
    rewriteConnection: () => {
      const environment = appAtomRegistry.get(
        environmentPresentations.presentationAtom(environmentId),
      );
      if (
        environment?.connection.phase !== "connected" ||
        environment.serverConfig?.environment.capabilities.spokenRewrite !== true
      ) {
        return null;
      }
      return Option.getOrNull(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
    },
    rewrite: async (prepared, text, voiceId, signal) =>
      (await runSpeech(rewriteEnvironmentMessageForListening(prepared, text, voiceId), signal))
        .text,
  });
}

// One message read on its own, outside voice mode.

let single: {
  readonly utteranceId: string;
  readonly token: ReturnType<typeof acquireAudioSession>;
} | null = null;
let singleRequests = 0;
let singleSubscribed = false;

function endSingle(): void {
  const ended = single;
  if (!ended) return;
  single = null;
  if (!active) appAtomRegistry.set(readAloudAtom, null);
  void releaseAudioSession(ended.token).catch(() => {});
}

function stopSingle(): void {
  singleRequests += 1;
  if (!single) return;
  endSingle();
  void speechEngine?.stop().catch(() => {});
}

async function readSingle(input: ReadAloudRequest): Promise<void> {
  if (!speechEngine) return;
  stopSingle();
  const request = singleRequests;
  const token = acquireAudioSession("playback", stopSingle);
  // Dictation holds the microphone and the audio with it.
  if (!isAudioSessionOwner(token)) return;
  if (!singleSubscribed) {
    singleSubscribed = true;
    speechEngine.subscribe((event) => {
      if (event.type !== "progress" && event.id === single?.utteranceId) endSingle();
    });
  }
  const utteranceId = `read:${input.id}#${request}`;
  single = { utteranceId, token };
  appAtomRegistry.set(readAloudAtom, { id: input.id, phase: "preparing" });
  const text = await spokenText(input.markdown, {
    environmentId: input.environmentId,
    threadId: input.threadId,
  });
  if (request !== singleRequests) return;
  if (text.trim().length === 0) return endSingle();
  appAtomRegistry.set(readAloudAtom, { id: input.id, phase: "speaking" });
  try {
    await speechEngine.speak({
      id: utteranceId,
      text,
      environmentId: input.environmentId,
      agent: { environmentId: input.environmentId, threadId: input.threadId },
    });
  } catch {
    if (single?.utteranceId === utteranceId) endSingle();
  }
}

interface ReadAloudRequest {
  readonly id: string;
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  /** The thread the message is in, whose agent's voice reads it. */
  readonly threadId: ThreadId;
}

/** The Read aloud button on a message: starts reading it, or stops if it is the one being read. */
export function toggleReadAloud(input: ReadAloudRequest): void {
  const reading = appAtomRegistry.get(readAloudAtom);
  if (active) {
    const { session } = active;
    if (reading?.id === input.id) return session.skip();
    const { status } = session.currentView;
    // A reply in progress keeps the floor until it is sent or emptied.
    if (status !== "waiting" && status !== "reading" && status !== "paused") return;
    requested = input.id;
    appAtomRegistry.set(readAloudAtom, { id: input.id, phase: "preparing" });
    void session.readNow(input.id, input.markdown).then((taken) => {
      if (taken || requested !== input.id || active?.session !== session) return;
      requested = null;
      publish(active.threadKey, session.currentView);
    });
    return;
  }
  if (reading?.id === input.id) return stopSingle();
  void readSingle(input);
}

// Voice mode.

function publish(threadKey: string, view: VoiceModeView): void {
  if (active?.threadKey !== threadKey) return;
  appAtomRegistry.set(voiceModeAtom, { threadKey, threadRef: active.threadRef, view });
  if (view.readingId !== null && view.readingId === requested) requested = null;
  appAtomRegistry.set(
    readAloudAtom,
    view.readingId !== null && view.status === "reading"
      ? { id: view.readingId, phase: view.audible ? "speaking" : "preparing" }
      : requested !== null
        ? { id: requested, phase: "preparing" }
        : null,
  );
}

function activeTitle(): string {
  const threadRef = active?.threadRef;
  if (!threadRef) return "";
  return appAtomRegistry.get(environmentThreadShells.threadShellAtom(threadRef))?.title ?? "";
}

const KEEP_AWAKE_TAG = "voice-mode";

/** The phone's sound for voice mode, held from start to End across every agent it moves to. */
function createAudio(): VoiceModeAudio {
  const native = voiceModeNative!;
  const listeners = new Set<(signal: VoiceModeSignal) => void>();
  const emit = (signal: VoiceModeSignal) => {
    for (const listener of listeners) listener(signal);
  };
  let token: ReturnType<typeof acquireAudioSession> | null = null;
  return {
    start: async () => {
      if (!token || !isAudioSessionOwner(token)) {
        const claimed = acquireAudioSession("playback", () => {
          if (token === claimed) emit({ type: "taken" });
        });
        token = claimed;
      }
      await native.startSession({ watchInputMute: VOICE_MODE_DIAGNOSTICS });
      // The Action button can only open the microphone with the app on screen.
      await activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    },
    stop: async () => {
      const held = token;
      token = null;
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
      await native.stopSession();
      if (held) await releaseAudioSession(held);
    },
    playCue: (cue) => native.playCue(cue),
    setNowPlaying: ({ status, playing }) =>
      void native
        .setNowPlaying({
          title: activeTitle(),
          subtitle: m(VOICE_MODE_STATUS_LABEL[status]),
          playing,
        })
        .catch(() => {}),
    output: () => native.route(),
    subscribe: (listener) => {
      listeners.add(listener);
      const subscriptions = [
        native.addListener("onRemoteCommand", ({ command }) =>
          listener({ type: "remote", command }),
        ),
        native.addListener("onInterruption", (event) => {
          if (event.type === "began") listener({ type: "interrupted" });
          else if (event.type === "ended") {
            listener({ type: "interruptionEnded", resume: event.resume });
          } else listener({ type: "taken" });
        }),
        native.addListener("onRouteChange", ({ reason, name, headphones }) =>
          listener({
            type: reason === "lost" ? "outputLost" : "outputGained",
            output: { name, headphones },
          }),
        ),
        native.addListener("onInput", ({ port, highQuality }) =>
          listener({ type: "input", input: port === "" ? null : { port, highQuality } }),
        ),
        native.addListener("onInputMute", ({ muted }) => listener({ type: "inputMute", muted })),
        native.addListener("onActionButton", ({ at }) => listener({ type: "actionButton", at })),
      ];
      return () => {
        listeners.delete(listener);
        for (const subscription of subscriptions) subscription.remove();
      };
    },
  };
}

function transcriber() {
  const route = appAtomRegistry.get(voiceRouteAtom);
  const chosen = route ? route.transcriber : appAtomRegistry.get(localVoiceTranscriberAtom);
  // Not wrapped to wait for the foreground, as dictation's is: voice mode keeps the app running
  // while locked, and a reply spoken then has to be written down then.
  return chosen === null || chosen === "checking" ? null : chosen;
}

/** Ends the running session; `handOver` keeps the sound for the next agent's session. */
async function endSession(options: { readonly handOver: boolean }): Promise<void> {
  const ended = active;
  if (!ended) return;
  active = null;
  requested = null;
  if (!options.handOver) {
    audio = null;
    appAtomRegistry.set(voiceModeAtom, null);
  }
  appAtomRegistry.set(readAloudAtom, null);
  ended.dispose();
  await ended.session.stop(options);
}

/**
 * Runs voice mode on an agent's thread, whether or not its screen is open. Already running on
 * another agent, it moves here without the off and on sounds: what was being read there stops,
 * and nothing already in this thread is read unasked.
 */
async function startVoiceMode(threadRef: ScopedThreadRef): Promise<void> {
  const native = voiceModeNative;
  if (!native || !speechEngine) return;
  const threadKey = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  if (active?.threadKey === threadKey) return;
  if (starting) {
    wanted = threadRef;
    return;
  }
  starting = true;
  appAtomRegistry.set(voiceModeStartingAtom, threadKey);
  const started = ends;
  try {
    const handOver = active !== null;
    await endSession({ handOver: true });
    if (started !== ends) return;
    stopSingle();
    // Each cue reads the saved mute as it plays, so the panel's switch takes effect at once.
    const shared =
      audio ??
      withMutableCues(createAudio(), () => readAloudPreferences().voiceModeCuesMuted === true);
    audio = shared;
    // The screen's reply box when the thread was open as voice mode came to it, else the thread's.
    const draftKey = hosts.get(threadKey)?.draftKey ?? threadKey;
    const host = () => hosts.get(threadKey);
    const tracker = createAgentMessageTracker();
    const threadAtom = environmentThreadDetails.threadAtom(threadRef);
    const recorder = createReplyRecorder({
      native,
      microphone: () => voiceModeMicrophone(readAloudPreferences()),
      ownerKey: draftKey,
      readText: () => getComposerDraftSnapshot(draftKey).text,
      getTranscriber: transcriber,
      requestPermission: requestRecordingPermissionsAsync,
      deleteRecording: (uri) => new File(uri).delete(),
    });
    const latest = tracker.next(appAtomRegistry.get(threadAtom)).latest;
    const session = new VoiceModeSession(
      {
        speech: speechEngine,
        audio: shared,
        recorder: {
          start: () => {
            const open = host();
            // A quote left open goes into the reply box first, as its tick would put it.
            if (open) open.openReplyBox();
            else addPendingCiteToDraft(threadKey, draftKey);
            recorder.start();
          },
          finish: recorder.finish,
          cancel: recorder.cancel,
          subscribe: recorder.subscribe,
        },
        replyBox: {
          read: () => getComposerDraftSnapshot(draftKey).text,
          write: (text) => setComposerDraftText(draftKey, text),
          subscribe: (listener) => appAtomRegistry.subscribe(composerDraftsAtom, listener),
        },
        send: () => {
          const open = host();
          if (open) return open.send();
          if (
            readPendingCite(threadKey) !== null &&
            addPendingCiteToDraft(threadKey, draftKey) === null
          ) {
            return Promise.resolve(false);
          }
          return sendVoiceReply(threadRef, draftKey);
        },
        prepare: (markdown) => spokenText(markdown, threadRef),
        threadRef,
        actionButtonWindow: () => voiceModeActionButtonWindow(readAloudPreferences()),
        onChange: (view) => publish(threadKey, view),
      },
      latest && { id: latest.id, text: toSpeakableText(latest.markdown) },
    );
    const subscriptions = [
      // Held open so the agent's messages keep arriving with the thread off screen or the phone locked.
      appAtomRegistry.subscribe(threadAtom, (thread) => {
        for (const message of tracker.next(thread).fresh) {
          // What the agent says after an automatic wake-up was not asked for aloud.
          if (message.asked || readAloudPreferences().readAloudWakeUps === true) {
            session.receive(message.id, message.markdown);
          }
        }
      }),
      appAtomRegistry.mount(localVoiceTranscriberAtom),
      appAtomRegistry.mount(mobilePreferencesAtom),
    ];
    active = {
      threadKey,
      threadRef,
      session,
      dispose: () => {
        for (const unsubscribe of subscriptions) unsubscribe();
        recorder.dispose();
      },
    };
    try {
      await session.start({ announce: !handOver });
    } catch (error) {
      await stopVoiceMode();
      throw error;
    }
    publish(threadKey, session.currentView);
    // Asked for now, while the screen is on: a first press of the stem with the phone locked
    // could not show the prompt.
    void requestRecordingPermissionsAsync().catch(() => {});
  } finally {
    starting = false;
    appAtomRegistry.set(voiceModeStartingAtom, null);
    const next = wanted;
    wanted = null;
    if (next) requestVoiceMode(next);
  }
}

export async function stopVoiceMode(): Promise<void> {
  wanted = null;
  ends += 1;
  if (active) return endSession({ handOver: false });
  const held = audio;
  audio = null;
  appAtomRegistry.set(voiceModeAtom, null);
  if (!held) return;
  await held.playCue("off").catch(() => {});
  await held.stop().catch(() => {});
}

/** The on-screen stand-ins for one, two and three presses of the headphone stem. */
export const voiceModeControls = {
  press: () => active?.session.press(),
  doublePress: () => active?.session.doublePress(),
  triplePress: () => active?.session.triplePress(),
};

/** Starts voice mode on an agent's thread, or moves it there from another agent. */
export function requestVoiceMode(threadRef: ScopedThreadRef): void {
  // The phone refuses the audio while a call or another recording holds it.
  void startVoiceMode(threadRef).catch((error: unknown) => {
    Dialog.alert(
      m(msg("Voice mode could not start")),
      error instanceof Error ? error.message : undefined,
    );
  });
}

/**
 * Lends voice mode a thread screen's reply box and send while the screen is up. Opening an
 * agent's thread while voice mode runs on another agent moves voice mode to it. Leaving the
 * screen leaves voice mode on.
 */
export function registerVoiceModeHost(threadKey: string, host: VoiceModeHost): () => void {
  hosts.set(threadKey, host);
  appAtomRegistry.set(voiceModeHostsAtom, new Set(hosts.keys()));
  if (host.agent && active !== null && active.threadKey !== threadKey) {
    requestVoiceMode(host.threadRef);
  }
  return () => {
    if (hosts.get(threadKey) !== host) return;
    hosts.delete(threadKey);
    appAtomRegistry.set(voiceModeHostsAtom, new Set(hosts.keys()));
  };
}
