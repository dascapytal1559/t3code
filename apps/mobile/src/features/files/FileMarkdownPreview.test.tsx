import { EnvironmentId, type FileCitation } from "@t3tools/contracts";
import { splitMarkdown } from "@t3tools/shared/markdownChunks";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { HeldSelection, SelectionContext } from "../../lib/heldSelection";

type CiteText = (
  text: string,
  held: HeldSelection | null,
  context: SelectionContext | null,
) => void;

const { pieces, stub } = vi.hoisted(() => ({
  pieces: [] as Array<{ markdown: string; onCiteText: CiteText | undefined }>,
  stub: () => null,
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: readonly unknown[];
    renderItem: (input: { item: unknown; index: number }) => ReactNode;
  }) => <div>{props.data.map((item, index) => props.renderItem({ item, index }))}</div>,
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (select: (state: { isVisible: boolean; height: number }) => number) =>
    select({ isVisible: false, height: 0 }),
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: () => ({}) },
  useNavigation: () => ({ dispatch: () => {} }),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string; onCiteText?: CiteText }) => {
    pieces.push({ markdown: props.markdown, onCiteText: props.onCiteText });
    return null;
  },
}));
vi.mock("../../state/pending-cite", () => ({ useHeldFileCiteSelection: () => null }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    appearance: { baseFontSize: 16 },
    fontFamilies: { regular: "System", bold: "System" },
    monoFontFamily: "Menlo",
  }),
}));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({ theme: "light" }) }));
vi.mock("../../native/useMarkdownImageSource", () => ({ useMarkdownImageSource: () => stub }));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: stub }));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: stub }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/AppText", () => ({ AppText: stub }));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: stub }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: stub }));
vi.mock("../threads/ThreadMarkdownImage", () => ({
  ThreadMarkdownImage: stub,
  ThreadMarkdownImageView: stub,
  ThreadMarkdownImageUnavailable: stub,
}));
vi.mock("../threads/ThreadMarkdownVideo", () => ({ ThreadMarkdownVideo: stub }));
vi.mock("./SourceFileSurface", () => ({ SourceFileSurface: stub }));

import { FileMarkdownPreview, type FileCiteTarget } from "./FileMarkdownPreview";

const environmentId = EnvironmentId.make("local");

afterEach(() => {
  pieces.length = 0;
});

function renderPreview(markdown: string, cite: FileCiteTarget | null) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  act(() =>
    root.render(
      <FileMarkdownPreview
        cwd="/repo"
        environmentId={environmentId}
        markdown={markdown}
        relativePath="docs/notes.md"
        threadId={null}
        cite={cite}
      />,
    ),
  );
  return {
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

// Fork: a passage selected in the rendered page is cited at its lines in the file, though the
// page renders the file in pieces that each start at their own line.
it("cites a passage of a later piece at its lines in the file", () => {
  const filler = Array.from(
    { length: 80 },
    (_, index) => `Filler paragraph ${index}. ${"Words to fill the piece. ".repeat(4)}`,
  );
  const markdown = [
    "---",
    "title: Notes",
    "---",
    "# Notes",
    "",
    ...filler.flatMap((paragraph) => [paragraph, ""]),
    "The cited sentence starts here",
    "and **ends** on the next line.",
    "",
  ].join("\n");
  expect(splitMarkdown(markdown).chunks.length).toBeGreaterThan(2);
  const onCite = vi.fn<(citation: FileCitation, held: unknown) => void>();
  using _preview = renderPreview(markdown, {
    threadKey: "local:thread",
    file: { environmentId, path: "/repo/docs/notes.md" },
    onCite,
  });

  const piece = pieces.find((candidate) => candidate.markdown.includes("The cited sentence"));
  expect(piece?.onCiteText).toBeDefined();
  act(() => piece!.onCiteText!("sentence starts here and ends", null, null));

  const lineOf = (text: string) => markdown.split("\n").indexOf(text) + 1;
  expect(onCite).toHaveBeenCalledExactlyOnceWith(
    {
      environmentId,
      path: "/repo/docs/notes.md",
      startLine: lineOf("The cited sentence starts here"),
      endLine: lineOf("and **ends** on the next line."),
      text: "sentence starts here and ends",
    },
    null,
  );
});

it("offers no Cite without a thread to cite into", () => {
  using _preview = renderPreview("# Notes\n\nA line.\n", null);
  expect(pieces.length).toBeGreaterThan(0);
  expect(pieces.every((piece) => piece.onCiteText === undefined)).toBe(true);
});
