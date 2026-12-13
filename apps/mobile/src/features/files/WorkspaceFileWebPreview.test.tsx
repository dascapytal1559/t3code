import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

type ShouldStartLoad = (request: { url: string; isTopFrame?: boolean }) => boolean;
type PageMessage = (event: { nativeEvent: { data: string } }) => void;

const webView = vi.hoisted(() => ({
  shouldStartLoad: null as ShouldStartLoad | null,
  onMessage: null as PageMessage | null,
  touch: null as (() => void) | null,
}));
const openURL = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("react-native", () => {
  const Slot = (props: { readonly children?: ReactNode }) => <div>{props.children}</div>;
  return {
    View: (props: { readonly children?: ReactNode; readonly onTouchStartCapture?: () => void }) => {
      if (props.onTouchStartCapture) webView.touch = props.onTouchStartCapture;
      return <div>{props.children}</div>;
    },
    Text: Slot,
    Platform: { OS: "android" },
    Linking: { openURL },
  };
});
vi.mock("react-native-webview", () => ({
  WebView: (props: {
    readonly onShouldStartLoadWithRequest: ShouldStartLoad;
    readonly onMessage?: PageMessage;
  }) => {
    webView.shouldStartLoad = props.onShouldStartLoadWithRequest;
    webView.onMessage = props.onMessage ?? null;
    return null;
  },
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/LoadingStrip", () => ({ LoadingStrip: () => null }));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("../../components/PdfPreview", () => ({ PdfPreview: () => null }));
vi.mock("../../components/ui/useBarInset", () => ({ useContentTopInset: () => 0 }));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../lib/attachmentDownload", () => ({ downloadAttachmentForPreview: vi.fn() }));
vi.mock("./FilePreviewFeedback", () => ({ FilePreviewLoading: () => null }));

import { WorkspaceFileWebPreview } from "./WorkspaceFileWebPreview";

it("hands top-frame links to other sites to the system browser", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
  const documentUri = "http://192.168.1.20:3773/api/assets/abc/report.html?token=t";
  act(() => root.render(<WorkspaceFileWebPreview uri={documentUri} />));
  const shouldStartLoad = webView.shouldStartLoad!;

  expect(shouldStartLoad({ url: "https://example.com/", isTopFrame: true })).toBe(false);
  await act(async () => {});
  expect(openURL).toHaveBeenCalledWith("https://example.com/");

  openURL.mockClear();
  const sameServer = "http://192.168.1.20:3773/api/assets/abc/other.html?token=t";
  expect(shouldStartLoad({ url: sameServer, isTopFrame: true })).toBe(true);
  expect(shouldStartLoad({ url: `${documentUri}#bottom`, isTopFrame: true })).toBe(true);
  expect(openURL).not.toHaveBeenCalled();
});

it("opens a file link only for the touch that clicked it", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  vi.useFakeTimers();
  const onOpenFile = vi.fn();
  act(() =>
    root.render(
      <WorkspaceFileWebPreview
        uri="http://192.168.1.20:3773/api/assets/abc/report.html?token=t"
        actions={{ onCite: null, onOpenFile }}
      />,
    ),
  );
  const openFile = (href: string) =>
    webView.onMessage!({
      nativeEvent: {
        data: JSON.stringify({
          jsonrpc: "2.0",
          method: "t3/notifications/file-preview-open-file",
          params: { href },
        }),
      },
    });

  openFile("notes.md");
  expect(onOpenFile).not.toHaveBeenCalled();

  webView.touch!();
  openFile("notes.md");
  openFile("other.md");
  expect(onOpenFile.mock.calls).toEqual([["notes.md"]]);

  webView.touch!();
  vi.advanceTimersByTime(1500);
  openFile("late.md");
  expect(onOpenFile).toHaveBeenCalledTimes(1);
});
