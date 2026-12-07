import {
  createEnvironmentSpeechEngine,
  projectVoice,
  untilAborted,
  type ClipPlayer,
  type SpeechEngine,
  type SpeechEvent,
} from "@t3tools/client-runtime/read-aloud/voice";
import {
  getEnvironmentSpeechSynthesisStatus,
  speakEnvironmentText,
} from "@t3tools/client-runtime/voice-input";
import type {
  EnvironmentId,
  EnvironmentSpeechSynthesisStatus,
  ScopedThreadRef,
} from "@t3tools/contracts";
import * as Option from "effect/Option";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { environmentPresentations } from "../state/presentation";
import { environmentSession } from "../state/session";
import { environmentThreadShells } from "../state/threads";

/**
 * How long one piece of a message may take to come back before the Mac's own voice reads on. A
 * voice's first use includes the environment fetching it, which takes a few seconds.
 */
const VOICE_REQUEST_TIMEOUT_MS = 10_000;

type Capability = "speechSynthesis" | "spokenRewrite";

/** The connection to an environment that offers `capability`, or null when it cannot be asked. */
export function environmentConnection(environmentId: EnvironmentId, capability: Capability) {
  const environment = appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId));
  if (
    environment?.connection.phase !== "connected" ||
    environment.serverConfig?.environment.capabilities[capability] !== true
  ) {
    return null;
  }
  return Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
}

const statuses = new Map<EnvironmentId, Promise<EnvironmentSpeechSynthesisStatus | null>>();

/** An environment's voices, asked once per auto read; null while it cannot be asked. */
function voiceStatus(environmentId: EnvironmentId) {
  let status = statuses.get(environmentId);
  if (status === undefined) {
    const prepared = environmentConnection(environmentId, "speechSynthesis");
    status =
      prepared === null
        ? Promise.resolve(null)
        : runEnvironmentSpeech(getEnvironmentSpeechSynthesisStatus(prepared)).catch(() => null);
    statuses.set(environmentId, status);
  }
  return status;
}

/** Forgets the voices asked for, so a model downloaded since is picked up. */
export function forgetVoiceStatus(): void {
  statuses.clear();
}

/**
 * The environment voice an agent is read in, with the cues it performs: the one its environment
 * gives the agent's project (such as Albert's own), else the environment's default. The phone's
 * per-agent choices live on the phone, so the desktop does not see them.
 */
export async function agentVoice(
  agent: ScopedThreadRef,
): Promise<{ readonly id: string | undefined; readonly cues: ReadonlyArray<string> }> {
  const status = await voiceStatus(agent.environmentId);
  if (status === null) return { id: undefined, cues: [] };
  const projectId = appAtomRegistry.get(environmentThreadShells.threadShellAtom(agent))?.projectId;
  const id = projectVoice(status.voices, projectId);
  const reads = status.voices.find((voice) => voice.id === (id ?? status.defaultVoiceId));
  return { id, cues: reads?.cues ?? [] };
}

/**
 * Plays the environment's clips one after another on one audio element. Keeping a single element
 * keeps the Mac's media keys and AirPods presses pointed at it through the Media Session.
 */
function createAudioClipPlayer(audio: HTMLAudioElement): ClipPlayer {
  type Clip = { readonly id: string; readonly url: string; readonly rate: number };
  const listeners = new Set<Parameters<ClipPlayer["subscribe"]>[0]>();
  const emit = (type: "start" | "finish" | "cancel" | "error", id: string) => {
    for (const listener of listeners) listener({ type, id });
  };
  const queue: Clip[] = [];
  let current: Clip | null = null;

  const next = () => {
    if (current) URL.revokeObjectURL(current.url);
    current = queue.shift() ?? null;
    if (current === null) {
      audio.removeAttribute("src");
      return;
    }
    audio.src = current.url;
    audio.playbackRate = current.rate;
    const playing = current;
    audio.play().catch(() => {
      if (current !== playing) return;
      emit("error", playing.id);
      next();
    });
  };
  audio.addEventListener("playing", () => {
    if (current) emit("start", current.id);
  });
  audio.addEventListener("ended", () => {
    if (!current) return;
    emit("finish", current.id);
    next();
  });
  audio.addEventListener("error", () => {
    if (!current || !audio.getAttribute("src")) return;
    emit("error", current.id);
    next();
  });

  return {
    enqueue: async (id, data, rate) => {
      const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>]));
      queue.push({ id, url, rate });
      if (current === null) next();
    },
    stop: async () => {
      const dropped = [...(current ? [current] : []), ...queue.splice(0)];
      current = null;
      audio.pause();
      audio.removeAttribute("src");
      for (const clip of dropped) {
        URL.revokeObjectURL(clip.url);
        emit("cancel", clip.id);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The Mac's own voice, through the browser's speech synthesis, for when the environment cannot read. */
function createSystemSpeechEngine(synthesis: SpeechSynthesis): SpeechEngine {
  const listeners = new Set<(event: SpeechEvent) => void>();
  const emit = (event: SpeechEvent) => {
    for (const listener of listeners) listener(event);
  };
  let current: string | null = null;

  const stop = (replaced: boolean) => {
    const stopped = current;
    current = null;
    synthesis.cancel();
    if (stopped !== null) emit({ type: "stopped", id: stopped, replaced });
  };

  return {
    speak: async ({ id, text }) => {
      stop(true);
      current = id;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.onboundary = (event) => {
        if (current === id) emit({ type: "progress", id, offset: event.charIndex });
      };
      const end = () => {
        if (current !== id) return;
        current = null;
        emit({ type: "finished", id });
      };
      utterance.onend = end;
      // A cancel of our own clears `current` first; any other error ends the message.
      utterance.onerror = end;
      synthesis.speak(utterance);
    },
    stop: async () => stop(false),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The engine auto read speaks through: the environment's own voice, else the Mac's. */
export function createAutoReadSpeech(audio: HTMLAudioElement): SpeechEngine {
  return createEnvironmentSpeechEngine({
    player: createAudioClipPlayer(audio),
    fallback: createSystemSpeechEngine(window.speechSynthesis),
    request: ({ environmentId, agent }) => {
      const prepared = environmentConnection(environmentId, "speechSynthesis");
      if (prepared === null) return null;
      return async (text) => {
        const abort = new AbortController();
        const timer = setTimeout(
          () => abort.abort(new Error("The environment's voice took too long.")),
          VOICE_REQUEST_TIMEOUT_MS,
        );
        try {
          const voice = agent ? await untilAborted(agentVoice(agent), abort.signal) : undefined;
          return await untilAborted(
            runEnvironmentSpeech(speakEnvironmentText(prepared, text, voice?.id), {
              signal: abort.signal,
            }),
            abort.signal,
          );
        } finally {
          clearTimeout(timer);
        }
      };
    },
    rate: () => 1,
  });
}
