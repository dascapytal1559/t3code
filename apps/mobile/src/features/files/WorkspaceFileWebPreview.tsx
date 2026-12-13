import {
  FILE_PREVIEW_NATIVE_ACTIONS_SCRIPT,
  type FilePreviewSelection,
  readFilePreviewOpenFile,
  readFilePreviewSelection,
} from "@t3tools/shared/filePreviewActions";
import * as Clipboard from "expo-clipboard";
import { T, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, View } from "react-native";
import { WebView, type WebViewMessageEvent, type WebViewProps } from "react-native-webview";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { FilePreviewLoading } from "./FilePreviewFeedback";
import { LoadingStrip } from "../../components/ui/LoadingStrip";
import { PdfPreview } from "../../components/PdfPreview";
import { ControlPill } from "../../components/ui/ControlPill";
import { useHardwareBack } from "../../lib/backHandler";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { isPdfPreviewUri } from "../../lib/pdfPreview";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";
import { useContentTopInset } from "../../components/ui/useBarInset";
import type { DocumentWebActions } from "./useDocumentWebActions";

export function WorkspaceFileWebPreview(props: {
  readonly uri: string | null;
  /** Fork: Cite and file links for a workspace page. */
  readonly actions?: DocumentWebActions | undefined;
  /** Fork: the height of the quote's box docked over the page, 0 without one. */
  readonly bottomInset?: number | undefined;
}) {
  const gt = useGT();
  if (props.uri === null) {
    return <FilePreviewLoading message={gt`Preparing preview...`} background="card" />;
  }
  return (
    <DocumentWebPreview
      key={props.uri}
      uri={props.uri}
      actions={props.actions}
      bottomInset={props.bottomInset ?? 0}
    />
  );
}

// Fork: the page reports its selection and file links. Its own script can send the same reports
// and change the selected text the menu reads, so at worst it shapes a quote the reader cites
// or opens a file in the viewer.
function readPageMessage(event: WebViewMessageEvent): unknown {
  try {
    return JSON.parse(event.nativeEvent.data);
  } catch {
    return undefined;
  }
}

const OPEN_FILE_TOUCH_WINDOW_MS = 1000;

function isOtherSiteWebLink(url: string, documentUri: string): boolean {
  try {
    const target = new URL(url);
    return /^https?:$/.test(target.protocol) && target.origin !== new URL(documentUri).origin;
  } catch {
    return false;
  }
}

function DocumentWebPreview(props: {
  readonly uri: string;
  readonly actions: DocumentWebActions | undefined;
  readonly bottomInset: number;
}) {
  const headerInset = useContentTopInset();
  const gt = useGT();
  const webViewRef = useRef<WebView<object>>(null);
  // The page's last selection report, for the text around the selection a quote is matched by.
  const pageSelection = useRef<FilePreviewSelection | null>(null);
  // The page's script can post a file link at any time, but cannot touch the screen.
  const touchedAt = useRef<number | null>(null);
  const { actions } = props;
  const onCite = actions?.onCite ?? null;
  const pageProps: Pick<
    WebViewProps,
    "injectedJavaScript" | "onMessage" | "menuItems" | "onCustomMenuSelection"
  > = {
    ...(actions
      ? {
          injectedJavaScript: FILE_PREVIEW_NATIVE_ACTIONS_SCRIPT,
          onMessage: (event: WebViewMessageEvent) => {
            const data = readPageMessage(event);
            const selection = readFilePreviewSelection(data);
            if (selection !== undefined) {
              pageSelection.current = selection;
              return;
            }
            const href = readFilePreviewOpenFile(data);
            if (href === undefined) return;
            const touched = touchedAt.current;
            touchedAt.current = null;
            if (touched !== null && Date.now() - touched <= OPEN_FILE_TOUCH_WINDOW_MS) {
              actions.onOpenFile(href);
            }
          },
        }
      : {}),
    // A custom item replaces the system's whole selection menu, so Copy comes along.
    ...(onCite
      ? {
          menuItems: [
            { key: "copy", label: gt({ context: "verb" })`Copy` },
            { key: "cite", label: gt({ context: "verb, quote selected text" })`Cite` },
          ],
          onCustomMenuSelection: ({ nativeEvent }) => {
            const text = nativeEvent.selectedText;
            if (nativeEvent.key === "copy") {
              void Clipboard.setStringAsync(text).catch(() => undefined);
              return;
            }
            if (nativeEvent.key !== "cite" || !text.trim()) return;
            const reported = pageSelection.current;
            const context =
              reported !== null && reported.text.trim() === text.trim()
                ? { before: reported.before, after: reported.after }
                : null;
            if (onCite(text, context)) {
              webViewRef.current?.injectJavaScript("window.getSelection().removeAllRanges();true;");
            }
          },
        }
      : {}),
  };
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [linkedPdf, setLinkedPdf] = useState<string | null>(null);

  useHardwareBack(linkedPdf !== null, () => {
    setLinkedPdf(null);
    return true;
  });

  if (isPdfPreviewUri(props.uri)) {
    return (
      <View className="flex-1" style={{ paddingTop: headerInset }}>
        <PdfPreview uri={props.uri} />
      </View>
    );
  }

  return (
    <View className="relative flex-1 bg-card">
      {linkedPdf ? (
        <View className="flex-1" style={{ paddingTop: headerInset }}>
          <PdfPreview key={linkedPdf} uri={linkedPdf} />
          <SafeAreaView edges={["bottom"]} className="border-t border-border px-4 py-2">
            <ControlPill
              label={gt`Back to document`}
              variant="pill"
              onPress={() => setLinkedPdf(null)}
            />
          </SafeAreaView>
        </View>
      ) : null}
      <View
        className="flex-1"
        style={
          linkedPdf
            ? { display: "none" }
            : Platform.OS === "android"
              ? { paddingBottom: props.bottomInset }
              : undefined
        }
        onTouchStartCapture={() => {
          touchedAt.current = Date.now();
        }}
      >
        <WebView
          ref={webViewRef}
          source={{ uri: props.uri }}
          {...pageProps}
          contentInset={{ bottom: props.bottomInset }}
          // react-native-webview defaults to "never", which starts the page under the header.
          contentInsetAdjustmentBehavior="automatic"
          decelerationRate={webViewDecelerationRate}
          originWhitelist={["*"]}
          allowsBackForwardNavigationGestures
          allowsFullscreenVideo
          allowsInlineMediaPlayback
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={(request) => {
            if (request.isTopFrame !== false && isPdfPreviewUri(request.url)) {
              setLinkedPdf(request.url);
              return false;
            }
            if (request.isTopFrame !== false && isOtherSiteWebLink(request.url, props.uri)) {
              void tryOpenWebLink(request.url, "file-preview");
              return false;
            }
            return true;
          }}
          startInLoadingState
          onLoadProgress={(event) => {
            setLoadProgress(event.nativeEvent.progress);
          }}
          onLoadStart={() => {
            setLoadProgress(0.05);
            setLoadError(null);
          }}
          onLoadEnd={() => {
            setLoadProgress(0);
          }}
          onError={(event) => {
            setLoadProgress(0);
            setLoadError(event.nativeEvent.description || gt`The file could not be rendered.`);
          }}
          renderLoading={() => (
            <View className="absolute inset-0 items-center justify-center bg-card">
              <AppActivityIndicator />
            </View>
          )}
          style={{ flex: 1, backgroundColor: "transparent" }}
        />
        <View pointerEvents="box-none" className="absolute inset-x-0" style={{ top: headerInset }}>
          {loadProgress > 0 && loadProgress < 1 ? <LoadingStrip progress={loadProgress} /> : null}
          {loadError ? (
            <View className="border-b border-border bg-card px-4 py-2">
              <Text className="text-xs font-t3-bold text-foreground">
                <T>Preview failed</T>
              </Text>
              <Text className="mt-0.5 text-xs leading-snug text-foreground-muted">{loadError}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
