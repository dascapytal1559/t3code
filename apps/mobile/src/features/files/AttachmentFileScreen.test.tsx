import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const shown = vi.hoisted(() => ({ draftKey: undefined as string | null | undefined }));

vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("react-native", () => ({ View: () => null }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../lib/attachmentDocument", () => ({
  useAttachmentDocument: () => ({ kind: "archive", error: null, uri: "file:///a.zip" }),
}));
vi.mock("../../lib/attachmentDownload", () => ({}));
vi.mock("../../lib/composerImages", () => ({ isFileBackedComposerAttachment: () => false }));
vi.mock("../../lib/copyTextWithHaptic", () => ({}));
vi.mock("../../state/use-composer-drafts", () => ({
  useComposerDraft: () => ({ attachments: [] }),
}));
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("../../state/assets", () => ({ useRefreshAssetUrl: () => vi.fn() }));
vi.mock("../../state/crew-thread", () => ({ useCrewThreadKeys: () => new Set(["env:worker"]) }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ appearance: {}, setCodeWordBreak: vi.fn() }),
}));
vi.mock("./ZipArchiveView", () => ({
  isZipFile: () => true,
  ZipArchiveView: (props: { draftKey: string | null }) => {
    shown.draftKey = props.draftKey;
    return null;
  },
}));
vi.mock("./AttachmentDocumentBody", () => ({
  AttachmentDocumentBody: () => null,
  nativeViewerKind: () => null,
}));

import { AttachmentFileScreen } from "./AttachmentFileScreen";

it.each([
  { threadId: "plain", draftKey: undefined, target: "env:plain" },
  { threadId: "worker", draftKey: undefined, target: null },
  { threadId: "worker", draftKey: "question-draft", target: null },
])(
  "a zip on $threadId opened from $draftKey adds its entries to $target",
  ({ threadId, draftKey, target }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const params = {
      environmentId: "env",
      threadId,
      attachmentId: "attachment",
      name: "a.zip",
      mimeType: "application/zip",
      sizeBytes: "10",
      ...(draftKey ? { draftKey } : {}),
    };
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<AttachmentFileScreen route={{ params } as never} />));
    act(() => root.unmount());

    expect(shown.draftKey).toBe(target);
  },
);
