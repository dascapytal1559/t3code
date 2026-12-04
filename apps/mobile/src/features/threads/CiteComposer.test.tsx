import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, MessageId, ThreadId, type AssistantCitation } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Children = { readonly children?: ReactNode };

const harness = vi.hoisted(() => ({
  voiceBlocks: false,
  flushed: 0,
  editor: null as null | {
    onChangeText: (text: string) => void;
    onFocus: () => void;
    onBlur: () => void;
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { absoluteFill: {} },
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: (props: Children & { accessibilityLabel: string; onPress: () => void }) => (
    <button type="button" onClick={props.onPress}>
      {props.accessibilityLabel}
    </button>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Children) => <div>{children}</div> },
}));
vi.mock("../../components/ComposerEditor", () => ({
  ComposerEditor: (props: {
    ref: { current: unknown };
    value: string;
    placeholder: string;
    readOnly: boolean;
    onChangeText: (text: string) => void;
    onFocus: () => void;
    onBlur: () => void;
  }) => {
    props.ref.current = {
      flushPendingInput: async () => {
        harness.flushed += 1;
      },
    };
    harness.editor = props;
    return <textarea aria-label={props.placeholder} value={props.value} readOnly />;
  },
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
  ComposerToolbarRow: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useComposerTextRole: () => ({ lineHeight: 20 }),
}));
vi.mock("../voice-input/ComposerDictationControl", () => ({
  ComposerDictationCancelAction: () => null,
  ComposerDictationDraftContent: ({ children }: Children) => <div>{children}</div>,
  ComposerDictationError: () => null,
  ComposerDictationPrimaryAction: () => null,
  ComposerDictationStartAction: () => <button type="button">Dictate</button>,
  ComposerDictationStatus: () => null,
  ComposerDictationToolbar: () => null,
}));
vi.mock("../voice-input/useVoiceInputController", () => ({
  useVoiceInputController: () => ({
    state: { phase: "idle" },
    elapsedSeconds: 0,
    audioLevels: [],
    blocksSubmission: harness.voiceBlocks,
    isAvailable: true,
    start: () => {},
    stop: () => {},
    cancel: () => {},
  }),
}));
vi.mock("../voice-input/voiceInputPresentation", () => ({
  resolveVoiceComposerPresentation: () => ({ statusKind: "idle" }),
}));
vi.mock("./use-composer-command-menu", () => ({
  resolveComposerMenuSelection: () => ({ start: 0, end: 0 }),
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { clearPendingCite, readPendingCite, startPendingCite } from "../../state/pending-cite";
import { CiteComposer } from "./CiteComposer";

const THREAD = "env-1:thread-1";
const quote: AssistantCitation = {
  version: 1,
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
  messageId: MessageId.make("message-9"),
  text: "Grey fades in the sun.",
  start: 0,
  end: 22,
  prefix: "",
  suffix: " Green holds.",
};

function render() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onFinalize = vi.fn();
  const onDelete = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  startPendingCite(THREAD, { citation: quote, held: null });
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <CiteComposer
          threadKey={THREAD}
          threadTitle="Paint the shed"
          environmentId={EnvironmentId.make("env-1")}
          hidden={false}
          bottomInset={0}
          onHeightChange={() => {}}
          onEditorFocusChange={() => {}}
          onFinalize={onFinalize}
          onDelete={onDelete}
        />
      </RegistryContext.Provider>,
    ),
  );
  return {
    container,
    onFinalize,
    onDelete,
    labels: () => [...container.querySelectorAll("button")].map((entry) => entry.textContent),
    button: (label: string) =>
      [...container.querySelectorAll("button")].find((entry) => entry.textContent === label)!,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

afterEach(() => {
  clearPendingCite(THREAD);
  harness.voiceBlocks = false;
  harness.flushed = 0;
  harness.editor = null;
});

describe("CiteComposer", () => {
  it("offers only delete, dictation and the tick around the comment", () => {
    using view = render();

    expect(view.labels()).toEqual(["Delete quote", "Dictate", "Add quote to draft"]);
    expect(view.container.querySelector("textarea")?.getAttribute("aria-label")).toBe(
      "Add an optional comment…",
    );
  });

  it("keeps what is typed as the quote's comment", () => {
    using view = render();

    act(() => harness.editor!.onChangeText("Is that true for the shed?"));

    expect(readPendingCite(THREAD)?.comment).toBe("Is that true for the shed?");
    expect(view.container.querySelector("textarea")?.value).toBe("Is that true for the shed?");
  });

  it("finalises after the editor hands over its last input, and says whether it held the keyboard", async () => {
    using view = render();

    await act(async () => view.button("Add quote to draft").click());
    expect(harness.flushed).toBe(1);
    expect(view.onFinalize).toHaveBeenLastCalledWith(false);

    act(() => harness.editor!.onFocus());
    await act(async () => view.button("Add quote to draft").click());
    expect(view.onFinalize).toHaveBeenLastCalledWith(true);

    act(() => harness.editor!.onBlur());
    await act(async () => view.button("Add quote to draft").click());
    expect(view.onFinalize).toHaveBeenLastCalledWith(false);
  });

  it("deletes without finalising", () => {
    using view = render();

    act(() => view.button("Delete quote").click());

    expect(view.onDelete).toHaveBeenCalledTimes(1);
    expect(view.onFinalize).not.toHaveBeenCalled();
  });

  it("holds the tick and the comment while dictation is being transcribed", async () => {
    harness.voiceBlocks = true;
    using view = render();

    expect(view.button("Add quote to draft").disabled).toBe(true);
    expect(harness.editor).toMatchObject({ readOnly: true });
    act(() => harness.editor!.onChangeText("typed over the transcript"));
    expect(readPendingCite(THREAD)?.comment).toBe("");
    // Delete stays: it is the way out of a dictation that went wrong.
    act(() => view.button("Delete quote").click());
    expect(view.onDelete).toHaveBeenCalledTimes(1);
  });
});
