import {
  type AssistantCitation,
  EnvironmentId,
  MessageId,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  ThreadId,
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

import {
  clearPendingCite,
  readPendingCite,
  setPendingCiteComment,
  startPendingCite,
} from "../../state/pending-cite";
import { citeCommentVoiceKey } from "../../state/cite-comment-voice-key";
import {
  addPendingCiteToDraft,
  citationFitsDraft,
  finalizePendingCite,
  useCiteDictationPending,
} from "./citeDraft";
import { createVoiceInputTarget, VoiceInputSession } from "../voice-input/voiceInputSession";

const THREAD = "env-1:thread-1";
const replyQuote: AssistantCitation = {
  version: 1,
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
  messageId: MessageId.make("message-1"),
  text: "The first boat leaves soon after dawn.",
  start: 12,
  end: 49,
  prefix: "Timetable: ",
  suffix: " Book ahead.",
};

afterEach(() => {
  clearPendingCite(THREAD);
  harness.drafts = {};
  harness.alerts = [];
});

describe("finalizePendingCite", () => {
  it("puts the quote into the draft as a chip, with its comment", () => {
    harness.drafts[THREAD] = "Before we sail:";
    startPendingCite(THREAD, { citation: replyQuote, held: null });
    setPendingCiteComment(THREAD, "  Is this still the timetable? ");

    expect(finalizePendingCite(THREAD, THREAD)).toBe(true);

    const draft = harness.drafts[THREAD]!;
    expect(draft.startsWith("Before we sail: [Assistant quote](t3-citation://v1/env-1/")).toBe(
      true,
    );
    expect(collectAssistantCitations(draft).map(({ citation }) => citation)).toStrictEqual([
      { ...replyQuote, comment: "Is this still the timetable?" },
    ]);
    const sent = expandAssistantCitationsForProvider(draft);
    expect(sent.startsWith("Before we sail: [assistant-quote-1] \n\n<assistant_citations>")).toBe(
      true,
    );
    expect(harness.alerts).toEqual([]);
  });

  it("has nothing to do when no quote is open", () => {
    expect(finalizePendingCite(THREAD, null)).toBe(true);
    expect(harness.drafts).toEqual({});
  });

  it("keeps the quote open and says why when it would make the message too long", () => {
    harness.drafts[THREAD] = "a".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    startPendingCite(THREAD, { citation: replyQuote, held: null });

    expect(finalizePendingCite(THREAD, THREAD)).toBe(false);

    expect(harness.drafts[THREAD]).toHaveLength(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    expect(harness.alerts).toEqual(["Could not add quote"]);
  });
});

describe("addPendingCiteToDraft", () => {
  it("puts the quote into the draft, closes it and counts the quotes now waiting there", () => {
    startPendingCite(THREAD, { citation: replyQuote, held: null });
    expect(addPendingCiteToDraft(THREAD, THREAD)).toBe(1);
    expect(readPendingCite(THREAD)).toBeNull();

    startPendingCite(THREAD, {
      citation: { ...replyQuote, start: 60, end: 70, text: "Book ahead" },
      held: null,
    });
    expect(addPendingCiteToDraft(THREAD, THREAD)).toBe(2);
    expect(readPendingCite(THREAD)).toBeNull();
    expect(collectAssistantCitations(harness.drafts[THREAD]!)).toHaveLength(2);
  });

  it("adds nothing when no quote is open", () => {
    expect(addPendingCiteToDraft(THREAD, THREAD)).toBeNull();
    expect(harness.drafts).toEqual({});
  });

  it("leaves the quote open when it would make the message too long", () => {
    harness.drafts[THREAD] = "a".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    startPendingCite(THREAD, { citation: replyQuote, held: null });

    expect(addPendingCiteToDraft(THREAD, THREAD)).toBeNull();

    expect(readPendingCite(THREAD)).not.toBeNull();
    expect(harness.alerts).toEqual(["Could not add quote"]);
  });
});

describe("citationFitsDraft", () => {
  it("says why a quote cannot start when the draft has no room for it", () => {
    expect(citationFitsDraft(THREAD, replyQuote)).toBe(true);
    expect(harness.alerts).toEqual([]);

    harness.drafts[THREAD] = "a".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS);
    expect(citationFitsDraft(THREAD, replyQuote)).toBe(false);
    expect(harness.alerts).toEqual(["Could not add quote"]);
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
