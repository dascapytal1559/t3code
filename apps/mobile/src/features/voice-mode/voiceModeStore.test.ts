import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const fakes = vi.hoisted(() => {
  const spoken: Array<{ readonly text: string; readonly agent: unknown }> = [];
  const listeners = new Set<() => void>();
  return {
    spoken,
    /** Resolves once `text` has been handed to the speech engine. */
    heard: (text: string) =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (!spoken.some((utterance) => utterance.text === text)) return;
          listeners.delete(check);
          resolve();
        };
        listeners.add(check);
        check();
      }),
    native: {
      startSession: async () => {},
      stopSession: async () => {},
      playCue: async () => {},
      setNowPlaying: async () => {},
      route: async () => ({ name: "Test Pods", port: "BluetoothA2DPOutput" }),
      addListener: () => ({ remove: () => {} }),
    },
    speech: {
      speak: async (input: { readonly text: string; readonly agent: unknown }) => {
        spoken.push({ text: input.text, agent: input.agent });
        for (const listener of listeners) listener();
      },
      stop: async () => {},
      subscribe: () => () => {},
    },
  };
});

vi.mock("../../native/voiceMode", () => ({ voiceModeNative: fakes.native }));
vi.mock("./activeSpeechEngine", () => ({
  speechEngine: fakes.speech,
  readAloudPreferences: () => ({}),
  environmentVoiceFor: async () => ({ cues: [], id: undefined }),
}));
vi.mock("./spokenText", () => ({
  prepareSpokenText: async (markdown: string) => markdown,
}));
vi.mock("./replyRecorder", () => ({
  voiceModeMicrophone: () => "phone",
  createReplyRecorder: () => ({
    start: () => {},
    finish: () => {},
    cancel: () => {},
    subscribe: () => () => {},
    dispose: () => {},
  }),
}));
vi.mock("./sendVoiceReply", () => ({ sendVoiceReply: async () => true }));
vi.mock("../../lib/audioSession", () => ({
  acquireAudioSession: () => ({ released: false }),
  isAudioSessionOwner: () => true,
  releaseAudioSession: async () => {},
}));
vi.mock("expo-audio", () => ({ requestRecordingPermissionsAsync: async () => ({}) }));
vi.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {},
}));
vi.mock("expo-file-system", () => ({ File: vi.fn() }));
vi.mock("../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("@t3tools/client-runtime/voice-input", () => ({
  rewriteEnvironmentMessageForListening: () => null,
}));
vi.mock("../voice-input/voiceDestination", () => ({
  runSpeech: async () => ({ text: "" }),
  voiceRouteAtom: Atom.make(null),
}));
vi.mock("../voice-input/VoiceInputProvider", () => ({
  localVoiceTranscriberAtom: Atom.make(null),
}));
vi.mock("../../state/preferences", () => ({ mobilePreferencesAtom: Atom.make(null) }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationAtom: () => Atom.make(null) },
}));
vi.mock("../../state/session", () => ({
  environmentSession: { preparedConnectionValueAtom: () => Atom.make(null) },
}));
vi.mock("../../state/pending-cite", () => ({ readPendingCite: () => null }));
vi.mock("../threads/citeDraft", () => ({ addPendingCiteToDraft: () => null }));
vi.mock("../../state/use-composer-drafts", () => ({
  composerDraftsAtom: Atom.make({}),
  getComposerDraftSnapshot: () => ({ text: "" }),
  setComposerDraftText: () => {},
}));
vi.mock("../../state/threads", () => {
  const details = new Map<string, Atom.Writable<unknown>>();
  const titles: Record<string, string> = { "thread-a": "Fix the build", "thread-b": "Plan" };
  return {
    environmentThreadDetails: {
      threadAtom: (ref: { threadId: string }) => {
        let atom = details.get(ref.threadId);
        if (!atom) {
          atom = Atom.make<unknown>(null).pipe(Atom.keepAlive);
          details.set(ref.threadId, atom);
        }
        return atom;
      },
    },
    environmentThreadShells: {
      threadShellAtom: (ref: { environmentId: string; threadId: string }) =>
        Atom.make({
          title: titles[ref.threadId],
          environmentId: ref.environmentId,
          projectId: `project-${ref.threadId}`,
        }),
    },
  };
});
vi.mock("../../state/projects", () => ({
  environmentProjects: {
    projectAtom: (ref: { projectId: string }) =>
      Atom.make(
        ref.projectId === "project-thread-a" ? { title: "Albert", agentName: "Albert" } : null,
      ),
  },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";
import { voiceModeAgentNameAtom } from "./voiceModeAgent";
import { heardInVoiceMode, voiceModeAtom } from "./voiceModeAtom";
import {
  registerVoiceModeHost,
  requestVoiceMode,
  stopVoiceMode,
  toggleReadAloud,
  voiceModeStartingAtom,
} from "./voiceModeStore";

const environmentId = "env-1" as EnvironmentId;
const agentA: ScopedThreadRef = { environmentId, threadId: "thread-a" as ThreadId };
const agentB: ScopedThreadRef = { environmentId, threadId: "thread-b" as ThreadId };
const keyA = "env-1:thread-a";
const keyB = "env-1:thread-b";

/** The agent's replies so far, as the thread's detail atom carries them. */
function replies(threadRef: ScopedThreadRef, ...texts: ReadonlyArray<string>): void {
  appAtomRegistry.set(environmentThreadDetails.threadAtom(threadRef) as Atom.Writable<unknown>, {
    projection: {
      visibleTurnItems: texts.map((text, index) => ({
        visibility: "local",
        item: {
          type: "assistant_message",
          messageId: `${threadRef.threadId}-${index}`,
          parentItemId: null,
          streaming: false,
          text,
        },
      })),
    },
  });
}

/** Opens a thread's screen, as ThreadDetailScreen does through useVoiceModeHost. */
function openScreen(threadKey: string): () => void {
  return registerVoiceModeHost(threadKey, {
    draftKey: `draft:${threadKey}`,
    openReplyBox: () => {},
    send: async () => true,
  });
}

/** Turns voice mode on in an agent and resolves once it runs there. */
function turnOn(threadRef: ScopedThreadRef): Promise<void> {
  const threadKey = `${threadRef.environmentId}:${threadRef.threadId}`;
  return new Promise((resolve) => {
    const unsubscribe = appAtomRegistry.subscribe(voiceModeStartingAtom, (starting) => {
      if (starting !== null || appAtomRegistry.get(voiceModeAtom)?.threadKey !== threadKey) return;
      unsubscribe();
      resolve();
    });
    requestVoiceMode(threadRef);
  });
}

beforeEach(() => {
  replies(agentA);
  replies(agentB);
});

afterEach(async () => {
  await stopVoiceMode();
  fakes.spoken.length = 0;
});

describe("voice mode belongs to the agent it was turned on in", () => {
  it("stays with that agent when another agent's thread is opened", async () => {
    await turnOn(agentA);
    const closeB = openScreen(keyB);
    expect(appAtomRegistry.get(voiceModeStartingAtom)).toBeNull();
    expect(appAtomRegistry.get(voiceModeAtom)?.threadKey).toBe(keyA);
    closeB();
  });

  it("reads the bound agent's replies while another agent's thread is open, and not the other's", async () => {
    await turnOn(agentA);
    const closeB = openScreen(keyB);
    replies(agentB, "From B.");
    replies(agentA, "From A.");
    await fakes.heard("From A.");
    expect(fakes.spoken).toEqual([{ text: "From A.", agent: agentA }]);
    closeB();
  });

  it("marks only the bound agent's messages as heard", async () => {
    await turnOn(agentA);
    openScreen(keyB)();
    expect(heardInVoiceMode(undefined, keyA)?.listening).toBe(true);
    expect(heardInVoiceMode(undefined, keyB)).toBeUndefined();
  });

  it("is taken over by another agent only when turned on there", async () => {
    await turnOn(agentA);
    await turnOn(agentB);
    expect(heardInVoiceMode(undefined, keyA)).toBeUndefined();
    expect(heardInVoiceMode(undefined, keyB)?.listening).toBe(true);
    replies(agentA, "From A.");
    replies(agentB, "From B.");
    await fakes.heard("From B.");
    expect(fakes.spoken).toEqual([{ text: "From B.", agent: agentB }]);
  });

  it("names its agent as the home does, and follows a takeover", async () => {
    await turnOn(agentA);
    expect(appAtomRegistry.get(voiceModeAgentNameAtom)).toBe("Albert");
    await turnOn(agentB);
    expect(appAtomRegistry.get(voiceModeAgentNameAtom)).toBe("Plan");
    await stopVoiceMode();
    expect(appAtomRegistry.get(voiceModeAgentNameAtom)).toBeNull();
  });

  it("reads another agent's message on request in that agent's own voice, without moving", async () => {
    await turnOn(agentA);
    toggleReadAloud({
      id: "b-message",
      markdown: "Asked for from B.",
      environmentId,
      threadId: agentB.threadId,
    });
    await fakes.heard("Asked for from B.");
    expect(fakes.spoken).toEqual([{ text: "Asked for from B.", agent: agentB }]);
    expect(appAtomRegistry.get(voiceModeAtom)?.threadKey).toBe(keyA);
  });
});
