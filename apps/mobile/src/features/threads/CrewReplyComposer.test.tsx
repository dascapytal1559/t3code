import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { formatCrewReply } from "@t3tools/client-runtime/crew-reply";
import type { AssistantCitation } from "@t3tools/contracts";
import {
  expandAssistantCitationsForProvider,
  serializeAssistantCitation,
} from "@t3tools/shared/assistantCitations";
import * as Cause from "effect/Cause";
import type { ReactNode } from "react";
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

type Children = { readonly children?: ReactNode };

const harness = vi.hoisted(() => ({
  coordinator: null as unknown,
  drafts: new Map<string, { text: string; attachments: never[]; context: null }>(),
  listeners: new Set<() => void>(),
  startTurn: vi.fn(),
  alert: vi.fn(),
}));

function setDraft(key: string, text: string) {
  harness.drafts.set(key, { text, attachments: [], context: null });
  for (const listener of harness.listeners) listener();
}

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Children) => <div>{children}</div> },
}));
vi.mock("expo-haptics", () => ({
  notificationAsync: vi.fn(),
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("../../components/ComposerEditor", () => ({
  ComposerEditor: (props: { value: string; placeholder: string }) => (
    <textarea aria-label={props.placeholder} value={props.value} readOnly />
  ),
}));
vi.mock("../../components/ComposerSurface", () => ({
  COMPOSER_BOTTOM_GUTTER: 0,
  INLINE_EDITOR_MIN_WIDTH: 0,
  ComposerSurface: ({ children }: Children) => <div>{children}</div>,
  useCompactComposerEditor: () => ({
    isExpanded: false,
    containerStyle: {},
    editorStyle: {},
    editorProps: {},
    onRowLayout: () => {},
    onEditorLayout: () => {},
  }),
  useComposerChrome: () => ({ controlSize: "regular", borderRadius: 27, paddingVertical: 2 }),
  useComposerDock: () => ({ inSlab: false, paddingHorizontal: 12, paddingTop: 6 }),
  useComposerTextStyle: () => ({}),
}));
vi.mock("../../components/ComposerToolbar", () => ({
  ComposerActionButton: (props: {
    accessibilityLabel: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.accessibilityLabel}
    </button>
  ),
  ComposerInlineControl: (props: { label: string }) => <span>{props.label}</span>,
  ComposerToolbarRow: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ContextWindowRing", () => ({ ContextWindowRing: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: harness.alert }));
vi.mock("../../lib/threadContextWindow", () => ({
  formatContextWindowPercentage: (percentage: number) => `${percentage}%`,
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "message-1" }));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useComposerTextRole: () => ({ lineHeight: 20 }),
}));
vi.mock("../voice-input/ComposerDictationControl", () => ({
  ComposerDictationCancelAction: () => null,
  ComposerDictationDraftContent: ({ children }: Children) => <div>{children}</div>,
  ComposerDictationError: () => null,
  ComposerDictationPrimaryAction: () => null,
  ComposerDictationStartAction: () => null,
  ComposerDictationStatus: () => null,
  ComposerDictationToolbar: () => null,
}));
vi.mock("../voice-input/useVoiceInputController", () => ({
  useVoiceInputController: () => ({
    state: { phase: "idle" },
    elapsedSeconds: 0,
    audioLevels: [],
    blocksSubmission: false,
    isAvailable: false,
    start: () => {},
    stop: () => {},
    cancel: () => {},
  }),
}));
vi.mock("../voice-input/voiceInputPresentation", () => ({
  resolveVoiceComposerPresentation: () => ({ statusKind: "idle", showsSend: true }),
}));
vi.mock("./use-composer-command-menu", () => ({
  resolveComposerMenuSelection: () => ({ start: 0, end: 0 }),
}));
vi.mock("../../state/threads", () => ({ threadEnvironment: { startTurn: "startTurn" } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.startTurn }));
vi.mock("../../state/entities", () => ({ useQuietThreadShell: () => harness.coordinator }));
vi.mock("../../state/use-composer-drafts", () => {
  const empty = { text: "", attachments: [], context: null };
  const subscribe = (listener: () => void) => {
    harness.listeners.add(listener);
    return () => harness.listeners.delete(listener);
  };
  return {
    getComposerDraftSnapshot: (key: string) => harness.drafts.get(key) ?? empty,
    setComposerDraftText: (key: string, text: string) => {
      harness.drafts.set(key, { text, attachments: [], context: null });
      for (const listener of harness.listeners) listener();
    },
    clearComposerDraft: (key: string) => {
      harness.drafts.delete(key);
      for (const listener of harness.listeners) listener();
    },
    useComposerDraft: (key: string) =>
      useSyncExternalStore(subscribe, () => harness.drafts.get(key) ?? empty),
    useComposerDraftSelection: () => null,
  };
});

import { CrewReplyComposer } from "./CrewReplyComposer";
import { useCrewReplyCoordinator } from "./useCrewReplyCoordinator";

const worker = {
  environmentId: "env-1",
  id: "worker-1",
  title: "Fix the docs",
  crewOf: "firstmate",
  coordinator: false,
  archivedAt: null,
} as unknown as EnvironmentThreadShell;
const firstMate = {
  environmentId: "env-1",
  id: "firstmate",
  title: "FirstMate",
  coordinator: true,
  archivedAt: null,
  runtimeMode: "full-access",
  interactionMode: "default",
} as unknown as EnvironmentThreadShell;
const draftKey = "env-1:worker-1~crew-reply";

function render(overrides: { canStopThread?: boolean; onStopThread?: () => void } = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <CrewReplyComposer
        thread={worker}
        coordinator={firstMate}
        contextWindow={null}
        canOperateThread
        canStopThread={overrides.canStopThread ?? false}
        onStopThread={overrides.onStopThread ?? (() => {})}
        onResumeQueue={null}
        editorRef={{ current: null }}
        hidden={false}
        bottomInset={0}
        onHeightChange={() => {}}
        onEditorFocusChange={() => {}}
      />,
    ),
  );
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((entry) => entry.textContent === label);
  return {
    container,
    button,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

const quote: AssistantCitation = {
  version: 1,
  environmentId: "env-1",
  threadId: "worker-1",
  messageId: "message-9",
  text: "Grey fades in the sun.",
  start: 0,
  end: 22,
  prefix: "",
  suffix: " Green holds.",
  comment: "Is that true for the shed?",
} as AssistantCitation;

describe("CrewReplyComposer", () => {
  it("sends its draft, quote included, to FirstMate as one message naming the worker", async () => {
    harness.drafts.clear();
    harness.startTurn.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    const draft = `${serializeAssistantCitation(quote)} Go with green.`;
    setDraft(draftKey, draft);
    using view = render();

    await act(async () => view.button("Send to FirstMate")!.click());

    expect(harness.startTurn).toHaveBeenCalledTimes(1);
    const { environmentId, input } = harness.startTurn.mock.calls[0]![0];
    expect(environmentId).toBe("env-1");
    expect(input).toMatchObject({
      threadId: "firstmate",
      message: { messageId: "message-1", role: "user", attachments: [] },
      runtimeMode: "full-access",
      interactionMode: "default",
      dispatchMode: "queue",
      crewNote: { threadId: "worker-1", kind: "reply" },
    });
    expect(input.message.text).toBe(formatCrewReply({ thread: worker, text: draft }));
    // The agent gets the quote and its comment as it would from the desktop composer.
    const provider = expandAssistantCitationsForProvider(input.message.text);
    expect(provider).toContain("[assistant-quote-1] Go with green.");
    expect(provider).toContain('"comment": "Is that true for the shed?"');
    expect(provider).toContain('"messageId": "message-9"');
    expect(harness.drafts.has(draftKey)).toBe(false);
    expect(view.container.textContent).toContain("Sent to FirstMate");
  });

  it("keeps the draft when the send fails", async () => {
    harness.drafts.clear();
    harness.alert.mockReset();
    harness.startTurn.mockReset().mockResolvedValue({
      _tag: "Failure",
      cause: Cause.fail(new Error("offline")),
    });
    setDraft(draftKey, "Go with green.");
    using view = render();

    await act(async () => view.button("Send to FirstMate")!.click());

    expect(harness.drafts.get(draftKey)?.text).toBe("Go with green.");
    expect(harness.alert).toHaveBeenCalledWith("Could not send to FirstMate", expect.any(String));
  });

  it("stops the worker from an empty box while it runs", () => {
    harness.drafts.clear();
    const onStopThread = vi.fn();
    using view = render({ canStopThread: true, onStopThread });

    act(() => view.button("Stop agent")!.click());

    expect(onStopThread).toHaveBeenCalledTimes(1);
    expect(view.button("Send to FirstMate")).toBeUndefined();
  });
});

describe("useCrewReplyCoordinator", () => {
  function coordinatorFor(thread: EnvironmentThreadShell, composerNeeded: boolean) {
    let result: EnvironmentThreadShell | null | undefined;
    function Probe() {
      result = useCrewReplyCoordinator(thread, composerNeeded);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    act(() => root.unmount());
    return result;
  }

  it("names FirstMate on its worker's thread, and gives way to the composer when it is needed", () => {
    harness.coordinator = firstMate;
    expect(coordinatorFor(worker, false)).toBe(firstMate);
    expect(coordinatorFor(worker, true)).toBeNull();
  });

  it("leaves a thread that is not crew with its composer", () => {
    harness.coordinator = { ...firstMate, archivedAt: "2026-12-01T00:00:00.000Z" };
    expect(coordinatorFor(worker, false)).toBeNull();
    harness.coordinator = null;
    expect(coordinatorFor({ ...worker, crewOf: undefined } as EnvironmentThreadShell, false)).toBe(
      null,
    );
  });
});
