import { rewriteEnvironmentMessageForListening } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { requestRecordingPermissionsAsync } from "expo-audio";
import { File } from "expo-file-system";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import {
  acquireAudioSession,
  isAudioSessionOwner,
  releaseAudioSession,
} from "../../lib/audioSession";
import { voiceModeNative } from "../../native/voiceMode";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import {
  composerDraftsAtom,
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../../state/use-composer-drafts";
import {
  deviceMicrophoneOrder,
  localVoiceTranscriberAtom,
} from "../voice-input/VoiceInputProvider";
import { runSpeech, voiceRouteAtom } from "../voice-input/voiceDestination";
import { createAgentMessageTracker } from "./agentMessages";
import { createReplyRecorder } from "./replyRecorder";
import { toSpeakableText } from "./speakableText";
import { speechEngine } from "./activeSpeechEngine";
import { deviceLanguage, resolveVoice, speechRate } from "./speechEngine";
import { prepareSpokenText } from "./spokenText";
import type { VoiceModeStatus } from "./voiceModeMachine";
import {
  VoiceModeSession,
  type VoiceModeAudio,
  type VoiceModeSignal,
  type VoiceModeView,
} from "./voiceModeSession";

/** False on Android and on iOS builds made before voice mode: nothing here can speak. */
export const readAloudSupported = voiceModeNative !== null && speechEngine !== null;

export interface ActiveVoiceMode {
  readonly threadKey: string;
  readonly view: VoiceModeView;
}

/** The thread voice mode is running on, with what it is doing. One at a time. */
export const voiceModeAtom = Atom.make<ActiveVoiceMode | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:voice-mode"),
);

/** The threads on screen that voice mode could start on. */
export const voiceModeHostsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:voice-mode:hosts"),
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

export const VOICE_MODE_STATUS_LABEL: Record<VoiceModeStatus, string> = {
  waiting: msg("Waiting for the next message"),
  reading: msg("Reading", { $context: "voice mode status" }),
  paused: msg("Paused", { $context: "voice mode status" }),
  opening: msg("Opening the microphone"),
  listening: msg("Listening", { $context: "voice mode status" }),
  transcribing: msg("Writing down what you said"),
  ready: msg("Reply ready", { $context: "voice mode status" }),
  sending: msg("Sending", { $context: "voice mode status" }),
};

interface VoiceModeHost {
  readonly threadRef: ScopedThreadRef;
  /** The reply box's draft. */
  readonly draftKey: string;
  readonly title: () => string;
  /** Sends the reply box as the composer's send button would; false when nothing went out. */
  readonly send: () => Promise<boolean>;
}

const hosts = new Map<string, VoiceModeHost>();
let active: {
  readonly threadKey: string;
  readonly session: VoiceModeSession;
  readonly dispose: () => void;
} | null = null;
let starting = false;
/** A message asked for by its button while voice mode prepares it. */
let requested: string | null = null;
/** A thread voice mode was asked for on before its screen was up. */
let awaited: string | null = null;

function preferences(): Preferences {
  const current = appAtomRegistry.get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(current) ? current.value : {};
}

function voiceSettings() {
  const { readAloudVoice, readAloudSpeed } = preferences();
  return {
    voice: speechEngine
      ? resolveVoice(speechEngine.voices(), readAloudVoice ?? null, deviceLanguage())
      : null,
    rate: speechRate(readAloudSpeed),
  };
}

function spokenText(markdown: string, environmentId: EnvironmentId): Promise<string> {
  return prepareSpokenText(markdown, {
    rewriteConnection: () => {
      if (preferences().readAloudRewrite !== true) return null;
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
    rewrite: async (prepared, text, signal) =>
      (await runSpeech(rewriteEnvironmentMessageForListening(prepared, text), signal)).text,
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

async function readSingle(input: {
  readonly id: string;
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
}): Promise<void> {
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
  const text = await spokenText(input.markdown, input.environmentId);
  if (request !== singleRequests) return;
  if (text.trim().length === 0) return endSingle();
  appAtomRegistry.set(readAloudAtom, { id: input.id, phase: "speaking" });
  try {
    await speechEngine.speak({ id: utteranceId, text, ...voiceSettings() });
  } catch {
    if (single?.utteranceId === utteranceId) endSingle();
  }
}

/** The Read aloud button on a message: starts reading it, or stops if it is the one being read. */
export function toggleReadAloud(input: {
  readonly id: string;
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
}): void {
  const reading = appAtomRegistry.get(readAloudAtom);
  if (active) {
    const { session } = active;
    if (reading?.id === input.id) return session.skip();
    const { status } = session.currentView;
    // A reply in progress keeps the floor until it is sent or emptied.
    if (status !== "waiting" && status !== "reading" && status !== "paused") return;
    requested = input.id;
    appAtomRegistry.set(readAloudAtom, { id: input.id, phase: "preparing" });
    return session.readNow(input.id, input.markdown);
  }
  if (reading?.id === input.id) return stopSingle();
  void readSingle(input);
}

// Voice mode.

function publish(threadKey: string, view: VoiceModeView): void {
  if (active?.threadKey !== threadKey) return;
  appAtomRegistry.set(voiceModeAtom, { threadKey, view });
  if (view.readingId !== null && view.readingId === requested) requested = null;
  appAtomRegistry.set(
    readAloudAtom,
    view.readingId !== null && view.status === "reading"
      ? { id: view.readingId, phase: "speaking" }
      : requested !== null
        ? { id: requested, phase: "preparing" }
        : null,
  );
}

function createAudio(host: VoiceModeHost): VoiceModeAudio {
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
      await native.startSession();
    },
    stop: async () => {
      const held = token;
      token = null;
      await native.stopSession();
      if (held) await releaseAudioSession(held);
    },
    playCue: (cue) => native.playCue(cue),
    setNowPlaying: ({ status, playing }) =>
      void native
        .setNowPlaying({
          title: host.title(),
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

async function startVoiceMode(threadKey: string): Promise<void> {
  const host = hosts.get(threadKey);
  const native = voiceModeNative;
  if (!host || !native || !speechEngine || starting) return;
  if (active?.threadKey === threadKey) return;
  starting = true;
  try {
    await stopVoiceMode();
    stopSingle();
    const tracker = createAgentMessageTracker();
    const threadAtom = environmentThreadDetails.threadAtom(host.threadRef);
    const recorder = createReplyRecorder({
      native,
      ownerKey: host.draftKey,
      readText: () => getComposerDraftSnapshot(host.draftKey).text,
      getTranscriber: transcriber,
      requestPermission: requestRecordingPermissionsAsync,
      deleteRecording: (uri) => new File(uri).delete(),
      allowBluetoothMicrophone: () =>
        deviceMicrophoneOrder(preferences().microphones)[0]?.kind !== "builtIn",
    });
    const latest = tracker.next(appAtomRegistry.get(threadAtom)).latest;
    const session = new VoiceModeSession(
      {
        speech: speechEngine,
        audio: createAudio(host),
        recorder,
        replyBox: {
          read: () => getComposerDraftSnapshot(host.draftKey).text,
          write: (text) => setComposerDraftText(host.draftKey, text),
          subscribe: (listener) => appAtomRegistry.subscribe(composerDraftsAtom, listener),
        },
        send: host.send,
        prepare: (markdown) => spokenText(markdown, host.threadRef.environmentId),
        voice: voiceSettings,
        onChange: (view) => publish(threadKey, view),
      },
      latest && { id: latest.id, text: toSpeakableText(latest.markdown) },
    );
    const subscriptions = [
      // Held open so the agent's messages keep arriving with the thread off screen or the phone locked.
      appAtomRegistry.subscribe(threadAtom, (thread) => {
        for (const message of tracker.next(thread).fresh)
          session.receive(message.id, message.markdown);
      }),
      appAtomRegistry.mount(localVoiceTranscriberAtom),
      appAtomRegistry.mount(mobilePreferencesAtom),
    ];
    active = {
      threadKey,
      session,
      dispose: () => {
        for (const unsubscribe of subscriptions) unsubscribe();
        recorder.dispose();
      },
    };
    try {
      await session.start();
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
  }
}

export async function stopVoiceMode(): Promise<void> {
  const stopped = active;
  if (!stopped) return;
  active = null;
  requested = null;
  appAtomRegistry.set(voiceModeAtom, null);
  appAtomRegistry.set(readAloudAtom, null);
  stopped.dispose();
  await stopped.session.stop();
}

/** The on-screen stand-ins for one, two and three presses of the headphone stem. */
export const voiceModeControls = {
  press: () => active?.session.press(),
  doublePress: () => active?.session.doublePress(),
  triplePress: () => active?.session.triplePress(),
};

/** Starts voice mode on a thread, now or as soon as its screen is up. */
export function requestVoiceMode(threadKey: string): void {
  if (!hosts.has(threadKey)) {
    awaited = threadKey;
    return;
  }
  // The phone refuses the audio while a call or another recording holds it.
  void startVoiceMode(threadKey).catch((error: unknown) => {
    Dialog.alert(
      m(msg("Voice mode could not start")),
      error instanceof Error ? error.message : undefined,
    );
  });
}

/** Offers voice mode on a thread while its screen is up. Leaving the screen ends voice mode there. */
export function registerVoiceModeHost(threadKey: string, host: VoiceModeHost): () => void {
  hosts.set(threadKey, host);
  appAtomRegistry.set(voiceModeHostsAtom, new Set(hosts.keys()));
  // Opening any other thread first drops the request.
  const wanted = awaited === threadKey;
  awaited = null;
  if (wanted) requestVoiceMode(threadKey);
  return () => {
    if (hosts.get(threadKey) !== host) return;
    hosts.delete(threadKey);
    appAtomRegistry.set(voiceModeHostsAtom, new Set(hosts.keys()));
    if (active?.threadKey === threadKey) void stopVoiceMode();
  };
}
