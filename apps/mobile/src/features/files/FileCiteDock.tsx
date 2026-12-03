import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import type { FileCitation } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { KeyboardController, KeyboardStickyView } from "react-native-keyboard-controller";

import { useComposerBottomInset } from "../../components/ComposerSurface";
import { Toast } from "../../components/ui/Toast";
import { deriveBottomControlInsets, type NativeLayoutMetrics } from "../../lib/reserved-regions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType, useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import {
  clearPendingCite,
  startPendingCite,
  useCitingFile,
  type CitedFile,
  type HeldCiteSelection,
} from "../../state/pending-cite";
import { CiteComposer, citeCommentVoiceKey } from "../threads/CiteComposer";
import {
  addPendingCiteToDraft,
  citationFitsDraft,
  finalizePendingCite,
  useThreadCiteDraftKey,
} from "../threads/citeDraft";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import type { FileCiteTarget } from "./FileMarkdownPreview";

// The rendered page's own width, so the box lines up with it on a wide screen.
const PAGE_MAX_WIDTH = 760;
const ADDED_NOTICE_MS = 4_000;

/**
 * Fork: citing passages of a file into its thread. `target` is null where the file has no
 * thread to cite into; `citing` while one of this file's passages is the thread's open quote.
 */
export function useFileCite(thread: EnvironmentThreadShell | null, file: CitedFile | null) {
  const draftKey = useThreadCiteDraftKey(thread);
  const threadKey = thread === null ? null : scopedThreadKey(thread.environmentId, thread.id);
  const citing = useCitingFile(threadKey, file);
  const { session: voiceInputSession } = useGlobalVoiceInput();
  if (thread === null || threadKey === null || draftKey === null || file === null) return null;
  const target: FileCiteTarget = {
    threadKey,
    file,
    onCite: (citation: FileCitation, held: HeldCiteSelection | null) => {
      // Dictation into the draft or the open quote's comment is still writing there.
      if (
        (voiceInputSession.ownerKey === draftKey ||
          voiceInputSession.ownerKey === citeCommentVoiceKey(threadKey)) &&
        voiceInputBlocksSubmission(voiceInputSession.controller.currentState)
      ) {
        return;
      }
      // A quote still being cited is kept: it goes into the draft before the next one starts.
      if (!finalizePendingCite(threadKey, draftKey)) return;
      if (!citationFitsDraft(draftKey, citation)) {
        clearPendingCite(threadKey);
        return;
      }
      startPendingCite(threadKey, { citation, held });
      // The mark stands in for the selection from here; resigning its text view drops the handles.
      if (held !== null) void KeyboardController.dismiss();
    },
  };
  return { target, citing, threadKey, draftKey, thread };
}

/**
 * Fork: the foot of a file that can be cited. While one of its passages is cited it is the
 * thread's own CiteComposer, so the marked passage and its box are seen together. The tick puts
 * the quote into the thread's draft and stays in the file to read and cite on; a short notice
 * says the quote was added and how many now wait in the thread, which is not on screen.
 */
export function FileCiteDock(props: {
  readonly cite: NonNullable<ReturnType<typeof useFileCite>>;
  readonly onHeightChange: (height: number) => void;
}) {
  const { threadKey, draftKey, thread, citing } = props.cite;
  const gt = useGT();
  const composerBottomInset = useComposerBottomInset();
  const deviceType = useDeviceType();
  // The thread screen's composer host: the same metrics, so the same reserved regions and insets.
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const controlInsets = deriveBottomControlInsets(
    usesNativeWorkspaceColumns ? columnMetrics : screenMetrics,
  );
  const [focused, setFocused] = useState(false);
  const { session: voiceInputSession } = useGlobalVoiceInput();
  // `id` restarts the notice when the next quote is added while it still shows.
  const [added, setAdded] = useState<{ readonly count: number; readonly id: number } | null>(null);
  // Stable, so a re-render does not restart the notice's timer.
  const dismissAdded = useCallback(() => setAdded(null), []);
  // The next quote's box takes the notice's place.
  if (citing && added !== null) setAdded(null);
  if (!citing && added === null) return null;
  return (
    <>
      {!usesNativeWorkspaceColumns ? <NativeLayoutObserver onChange={setScreenMetrics} /> : null}
      <KeyboardStickyView
        // On the unfolded Duo the sidebar's search shares the keyboard; follow it only for ours.
        enabled={deviceType !== "duo-unfolded" || focused}
        pointerEvents="box-none"
        style={{ position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }}
        offset={{ closed: 0, opened: composerBottomInset }}
      >
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            bottom: controlInsets.bottom,
            left: controlInsets.left,
            right: controlInsets.right,
          }}
        >
          {citing ? (
            <CiteComposer
              key={threadKey}
              threadKey={threadKey}
              threadTitle={thread.title || gt("Untitled thread")}
              environmentId={thread.environmentId}
              hidden={false}
              bottomInset={composerBottomInset}
              contentMaxWidth={PAGE_MAX_WIDTH}
              onHeightChange={props.onHeightChange}
              onEditorFocusChange={setFocused}
              onFinalize={() => {
                const count = addPendingCiteToDraft(threadKey, draftKey);
                if (count === null) return;
                setFocused(false);
                setAdded({ count, id: (added?.id ?? 0) + 1 });
              }}
              onDelete={() => {
                voiceInputSession.cancel(citeCommentVoiceKey(threadKey));
                clearPendingCite(threadKey);
              }}
            />
          ) : added !== null ? (
            <QuoteAddedNotice key={added.id} count={added.count} onDismiss={dismissAdded} />
          ) : null}
        </View>
      </KeyboardStickyView>
    </>
  );
}

function QuoteAddedNotice(props: { readonly count: number; readonly onDismiss: () => void }) {
  const gt = useGT();
  const composerBottomInset = useComposerBottomInset();
  const { onDismiss } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the notice takes itself away on a timer
  useEffect(() => {
    const expiry = setTimeout(onDismiss, ADDED_NOTICE_MS);
    return () => clearTimeout(expiry);
  }, [onDismiss]);
  return (
    <View
      pointerEvents="box-none"
      className="w-full self-center px-[12px]"
      style={{ maxWidth: PAGE_MAX_WIDTH, paddingBottom: composerBottomInset + 8 }}
    >
      <Toast
        message={gt("Quote added")}
        description={gt(
          "{count, plural, one {{count} quote waiting in the thread} other {{count} quotes waiting in the thread}}",
          { count: props.count },
        )}
        dismissMode="swipe"
        onDismiss={onDismiss}
      />
    </View>
  );
}
