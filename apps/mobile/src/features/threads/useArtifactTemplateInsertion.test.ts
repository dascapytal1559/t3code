import { expect, it, vi } from "vite-plus/test";

vi.mock("../../lib/useStableCallback", () => ({
  useStableCallback: (callback: unknown) => callback,
}));
vi.mock("../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: () => ({ text: "Notes" }),
}));

import { useArtifactTemplateInsertion } from "./useArtifactTemplateInsertion";

const template = {
  artifactKind: "document",
  displayName: "Hello",
  skillDirectory: "/skills/hello",
  skillName: "hello",
} as const;

it("adds a template to an ordinary thread's draft and is not offered on a worker's reply box", () => {
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
  const onChangeDraftMessage = vi.fn();
  const setSelection = vi.fn();
  const insertion = (repliesToCoordinator: boolean) =>
    useArtifactTemplateInsertion({
      repliesToCoordinator,
      composerDraftKey: "env:thread",
      editorRef: { current: { focus: vi.fn(), setSelection } as never },
      onChangeDraftMessage,
    });

  expect(insertion(true)).toBeUndefined();
  expect(onChangeDraftMessage).not.toHaveBeenCalled();

  insertion(false)!(template);
  const draft = "Notes Create a document using this $hello about…";
  expect(onChangeDraftMessage).toHaveBeenCalledExactlyOnceWith(draft);
  expect(setSelection).toHaveBeenCalledWith({ start: draft.length, end: draft.length });
});
