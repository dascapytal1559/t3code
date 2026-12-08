import {
  EnvironmentId,
  MessageId,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  ThreadId,
  type FileCitation,
} from "@t3tools/contracts";
import {
  collectAssistantCitations,
  expandAssistantCitationsForProvider,
} from "@t3tools/shared/assistantCitations";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  drafts: {} as Record<string, string>,
  alerts: [] as string[],
  coordinator: null as object | null,
  composerNeeded: null as boolean | null,
  queuedRunId: null as string | null,
  requests: { approvals: [] as unknown[], userInputs: [] as unknown[] },
  voice: null as import("../voice-input/voiceInputSession").VoiceInputSession | null,
}));

vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string) => harness.alerts.push(title),
}));
vi.mock("../../state/use-composer-drafts", () => ({
  captureComposerDraftInsertion: (draftKey: string) => {
    const text = harness.drafts[draftKey] ?? "";
    return { text, start: text.length, end: text.length };
  },
  getComposerDraftSnapshot: (draftKey: string) => ({ text: harness.drafts[draftKey] ?? "" }),
  insertComposerDraftText: (
    draftKey: string,
    value: string,
    target: { text: string; start: number; end: number },
  ) => {
    harness.drafts[draftKey] =
      target.text.slice(0, target.start) + value + target.text.slice(target.end);
  },
}));
vi.mock("../../state/queued-run-edit", () => ({
  useQueuedRunEdit: () => (harness.queuedRunId === null ? null : { runId: harness.queuedRunId }),
}));
vi.mock("../../state/use-thread-detail", () => ({
  useSelectedThreadPendingRequests: () => harness.requests,
}));
vi.mock("../voice-input/VoiceInputProvider", async () => {
  const { useSyncExternalStore } = await import("react");
  const { voiceInputBlocksSubmission } = await import("@t3tools/client-runtime/voice-input");
  return {
    // The real hook's shape over a session the test drives: what it publishes, and the session.
    useGlobalVoiceInput: () => {
      const session = harness.voice!;
      const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
      return { ...snapshot, isBusy: voiceInputBlocksSubmission(snapshot.state), session };
    },
  };
});
vi.mock("./useCrewReplyCoordinator", () => ({
  useCrewReplyCoordinator: (_thread: unknown, composerNeeded: boolean) => {
    harness.composerNeeded = composerNeeded;
    return composerNeeded ? null : harness.coordinator;
  },
}));

import {
  clearPendingCite,
  readPendingCite,
  setPendingCiteComment,
  startPendingCite,
} from "../../state/pending-cite";
import { citeCommentVoiceKey } from "../../state/cite-comment-voice-key";
import { crewReplyDraftKey } from "../../state/crew-reply-draft-key";
import { queuedEditDraftKey } from "../../state/queued-edit-draft-key";
import {
  addPendingCiteToDraft,
  citationFitsDraft,
  finalizePendingCite,
  useCiteDictationPending,
  useThreadCiteDraftKey,
} from "./citeDraft";
import { createVoiceInputTarget, VoiceInputSession } from "../voice-input/voiceInputSession";

const THREAD = "env-1:thread-1";
const fileQuote: FileCitation = {
  environmentId: EnvironmentId.make("env-1"),
  path: "/repo/docs/harbour notes.md",
  startLine: 12,
  endLine: 14,
  text: "The first boat leaves soon after dawn.",
};

afterEach(() => {
  clearPendingCite(THREAD);
  harness.drafts = {};
  harness.alerts = [];
  harness.coordinator = null;
  harness.queuedRunId = null;
  harness.requests = { approvals: [], userInputs: [] };
});

describe("finalizePendingCite", () => {
  it("puts a file's passage into the draft as the desktop's file quote, with its comment", () => {
    harness.drafts[THREAD] = "Before we sail:";
    startPendingCite(THREAD, { citation: fileQuote, held: null });
    setPendingCiteComment(THREAD, "  Is this still the timetable? ");

    expect(finalizePendingCite(THREAD, THREAD)).toBe(true);

    const draft = harness.drafts[THREAD]!;
    expect(draft.startsWith("Before we sail: [File quote](t3-citation://v1/file/env-1?path=")).toBe(
      true,
    );
    expect(collectAssistantCitations(draft).map(({ citation }) => citation)).toStrictEqual([
      { ...fileQuote, comment: "Is this still the timetable?" },
    ]);
    // What the agent is sent: the reference in the message and the file, lines and quote after it.
    const sent = expandAssistantCitationsForProvider(draft);
    expect(sent.startsWith("Before we sail: [file-quote-1] \n\n<file_citations>")).toBe(true);
    expect(sent).toContain('"path": "/repo/docs/harbour notes.md"');
    expect(sent).toContain('"startLine": 12');
    expect(sent).toContain('"endLine": 14');
    expect(harness.alerts).toEqual([]);
  });

  it("has nothing to do when no quote is open", () => {
    expect(finalizePendingCite(THREAD, null)).toBe(true);
    expect(harness.drafts).toEqual({});
  });

  it("keeps the quote open and says why when it would make the message too long", () => {
    harness.drafts[THREAD] = "a".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    startPendingCite(THREAD, { citation: fileQuote, held: null });

    expect(finalizePendingCite(THREAD, THREAD)).toBe(false);

    expect(harness.drafts[THREAD]).toHaveLength(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    expect(harness.alerts).toEqual(["Could not add quote"]);
  });
});

describe("addPendingCiteToDraft", () => {
  it("puts the quote into the draft, closes it and counts the quotes now waiting there", () => {
    startPendingCite(THREAD, { citation: fileQuote, held: null });
    expect(addPendingCiteToDraft(THREAD, THREAD)).toBe(1);
    expect(readPendingCite(THREAD)).toBeNull();

    startPendingCite(THREAD, {
      citation: { ...fileQuote, startLine: 20, endLine: 20 },
      held: null,
    });
    expect(addPendingCiteToDraft(THREAD, THREAD)).toBe(2);
    expect(readPendingCite(THREAD)).toBeNull();
    expect(collectAssistantCitations(harness.drafts[THREAD]!)).toHaveLength(2);
  });

  it("adds nothing when no quote is open, which is not a failure", () => {
    expect(addPendingCiteToDraft(THREAD, THREAD)).toBe(0);
    expect(harness.drafts).toEqual({});
  });

  it("leaves the quote open when it would make the message too long", () => {
    harness.drafts[THREAD] = "a".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    startPendingCite(THREAD, { citation: fileQuote, held: null });

    expect(addPendingCiteToDraft(THREAD, THREAD)).toBeNull();

    expect(readPendingCite(THREAD)).not.toBeNull();
    expect(harness.alerts).toEqual(["Could not add quote"]);
  });
});

describe("citationFitsDraft", () => {
  it("says why a quote cannot start when the draft has no room for it", () => {
    expect(citationFitsDraft(THREAD, fileQuote)).toBe(true);
    expect(harness.alerts).toEqual([]);

    harness.drafts[THREAD] = "a".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    expect(citationFitsDraft(THREAD, fileQuote)).toBe(false);
    expect(harness.alerts).toEqual(["Could not add quote"]);
  });
});

describe("useThreadCiteDraftKey", () => {
  const thread = (
    source: unknown = { lineage: { relationshipToParent: null }, creationSource: "user" },
  ) =>
    ({
      environmentId: EnvironmentId.make("env-1"),
      id: ThreadId.make("thread-1"),
      source,
    }) as unknown as Parameters<typeof useThreadCiteDraftKey>[0];

  function draftKey(input: Parameters<typeof useThreadCiteDraftKey>[0]) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let key: string | null | undefined;
    function Probe() {
      key = useThreadCiteDraftKey(input);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    act(() => root.unmount());
    return key;
  }

  it("is the thread's own draft", () => {
    expect(draftKey(thread())).toBe(THREAD);
  });

  it("is the reply to FirstMate in a worker's thread", () => {
    harness.coordinator = {};
    expect(draftKey(thread())).toBe(crewReplyDraftKey(THREAD));
  });

  it("is the worker's own draft while a question or approval needs its composer", () => {
    harness.coordinator = {};
    harness.requests = { approvals: [], userInputs: [{ requestId: MessageId.make("question") }] };
    expect(draftKey(thread())).toBe(THREAD);
    expect(harness.composerNeeded).toBe(true);
  });

  it("is the queued message being edited", () => {
    harness.queuedRunId = "run-7";
    expect(draftKey(thread())).toBe(queuedEditDraftKey(THREAD, "run-7"));
  });

  it("is nothing without a thread, or in a provider's subagent thread, which has no message box", () => {
    expect(draftKey(null)).toBeNull();
    expect(
      draftKey(
        thread({ lineage: { relationshipToParent: "subagent" }, creationSource: "provider" }),
      ),
    ).toBeNull();
  });
});

describe("useCiteDictationPending", () => {
  function setup() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const session = new VoiceInputSession({
      recorder: {
        uri: "file:///voice.m4a",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => ({ locale: "en-US", transcribe: async () => "spoken text" }),
      }),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: () => {},
      sampleRecording: () => null,
      recordsInBackground: true,
      publishAudioLevels: () => {},
      keepAwake: () => () => {},
    });
    harness.voice = session;
    let pending: boolean | undefined;
    // One mounted screen across the dictation, as the thread is: the compiled hook keeps its cache.
    function Probe() {
      pending = useCiteDictationPending(THREAD, THREAD);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    return {
      pending: () => pending,
      dictateInto: (ownerKey: string) =>
        act(() =>
          session.start(createVoiceInputTarget(ownerKey, () => "", vi.fn(), { start: 0, end: 0 })),
        ),
      finish: () => act(() => session.controller.stop()),
      phase: () => session.controller.currentState.phase,
      [Symbol.dispose]: () => {
        act(() => root.unmount());
        session.dispose();
        harness.voice = null;
      },
    };
  }

  it.each([
    { into: "the thread's draft", ownerKey: THREAD },
    { into: "the open quote's comment", ownerKey: citeCommentVoiceKey(THREAD) },
  ])("holds while a dictation into $into is under way, and no longer", async ({ ownerKey }) => {
    using voice = setup();
    expect(voice.pending()).toBe(false);

    await voice.dictateInto(ownerKey);
    expect(voice.phase()).toBe("recording");
    expect(voice.pending()).toBe(true);

    // The session keeps its last owner, so only the dictation's state says it is over.
    await voice.finish();
    expect(voice.phase()).toBe("idle");
    expect(voice.pending()).toBe(false);
  });

  it("ignores a dictation into another draft", async () => {
    using voice = setup();
    await voice.dictateInto("env-1:thread-2");
    expect(voice.phase()).toBe("recording");
    expect(voice.pending()).toBe(false);
    await voice.finish();
  });
});
