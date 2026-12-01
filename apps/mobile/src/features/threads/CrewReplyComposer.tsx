import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isCrewOf } from "@t3tools/client-runtime/coordinator-group";
import { coordinatorMessageInput, formatCrewReply } from "@t3tools/client-runtime/crew-reply";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { MessageId } from "@t3tools/contracts";
import { formatTokens } from "@t3tools/shared/usageFormat";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef, useState, type RefObject } from "react";
import { Platform, View } from "react-native";
import Animated from "react-native-reanimated";

import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  INLINE_EDITOR_MIN_WIDTH,
  useCompactComposerEditor,
  useComposerChrome,
  useComposerTextStyle,
} from "../../components/ComposerSurface";
import {
  ComposerActionButton,
  ComposerInlineControl,
  ComposerToolbarRow,
} from "../../components/ComposerToolbar";
import { ContextWindowRing } from "../../components/ContextWindowRing";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { formatContextWindowPercentage } from "../../lib/threadContextWindow";
import { uuidv4 } from "../../lib/uuid";
import { crewReplyDraftKey } from "../../state/crew-reply-draft-key";
import { useQuietThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  clearComposerDraft,
  getComposerDraftSnapshot,
  setComposerDraftText,
  useComposerDraft,
  useComposerDraftSelection,
} from "../../state/use-composer-drafts";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import {
  ComposerDictationCancelAction,
  ComposerDictationDraftContent,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { resolveComposerMenuSelection } from "./use-composer-command-menu";

/**
 * The coordinator a worker's thread replies to, or null when the thread keeps its composer: it is
 * not crew, or an approval or question needs the composer, as on the desktop.
 */
export function useCrewReplyCoordinator(
  thread: EnvironmentThreadShell,
  composerNeeded: boolean,
): EnvironmentThreadShell | null {
  const coordinator = useQuietThreadShell(
    thread.crewOf === undefined ? null : scopeThreadRef(thread.environmentId, thread.crewOf),
  );
  return !composerNeeded && coordinator !== null && isCrewOf(thread, coordinator)
    ? coordinator
    : null;
}

// The thread composer's editor starts after its attachment button; this keeps the same text inset.
const EDITOR_LEADING_INSET = 14;

/**
 * Fork: the box on a FirstMate worker's thread, as on the desktop. Its words, quotes included, go
 * to the worker's coordinator as one user message naming the worker, never to the worker. Empty,
 * its button stops or resumes the worker, as the thread composer's does; the ring is the worker's
 * own context window, without Compact, since compacting a worker is FirstMate's call.
 */
export function CrewReplyComposer(props: {
  readonly thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "title">;
  readonly coordinator: Pick<EnvironmentThreadShell, "id" | "runtimeMode" | "interactionMode">;
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly canOperateThread: boolean;
  readonly canStopThread: boolean;
  readonly onStopThread: () => void;
  readonly onResumeQueue: (() => Promise<void>) | null;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly hidden: boolean;
  readonly bottomInset: number;
  readonly contentMaxWidth?: number;
  readonly onHeightChange: (height: number) => void;
  readonly onEditorFocusChange: (focused: boolean) => void;
}) {
  const { thread, editorRef } = props;
  const gt = useGT();
  const draftKey = crewReplyDraftKey(scopedThreadKey(thread.environmentId, thread.id));
  const draft = useComposerDraft(draftKey).text;
  const changeDraft = (text: string) => setComposerDraftText(draftKey, text);
  const [localSelection, setLocalSelection] = useState({ ownerKey: draftKey, start: 0, end: 0 });
  // A quote cited from the feed moves the caret past its chip.
  const insertedSelection = useComposerDraftSelection(draftKey, draft);
  const selection = resolveComposerMenuSelection({
    draftMessage: draft,
    ownerKey: draftKey,
    inserted: insertedSelection,
    local: localSelection,
  });
  const setSelection = (next: { start: number; end: number }) =>
    setLocalSelection({ ownerKey: draftKey, ...next });
  const bodyText = useComposerTextRole();
  const textStyle = useComposerTextStyle(bodyText);
  const chrome = useComposerChrome();
  const [focused, setFocused] = useState(false);
  const compactEditor = useCompactComposerEditor(bodyText, draft, Platform.OS === "ios" && focused);
  const voiceInput = useVoiceInputController({
    ownerKey: draftKey,
    label: thread.title,
    readDraftMessage: () => getComposerDraftSnapshot(draftKey).text,
    selection,
    disabled: !props.canOperateThread,
    hidden: props.hidden,
    onChangeDraftMessage: changeDraft,
    onChangeSelection: setSelection,
  });
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
  );
  const dictating = voicePresentation.statusKind === "active";
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const locked = sending || voiceInput.blocksSubmission;
  const hasContent = draft.trim().length > 0;
  const canSend = props.canOperateThread && !locked && hasContent;
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });

  // A second tap can land before the render that disables Send.
  const inFlight = useRef(false);
  const deliver = async () => {
    await editorRef.current?.flushPendingInput();
    const submitted = getComposerDraftSnapshot(draftKey);
    if (submitted.text.trim().length === 0) return;
    if ((submitted.context?.records.length ?? 0) > 0 || submitted.attachments.length > 0) {
      Dialog.alert(
        gt("Could not send to FirstMate"),
        gt(
          "A reply to FirstMate takes text and quotes only. Remove the pasted context, then send again.",
        ),
      );
      return;
    }
    setSending(true);
    const result = await startTurn({
      environmentId: thread.environmentId,
      input: coordinatorMessageInput({
        coordinator: props.coordinator,
        messageId: MessageId.make(uuidv4()),
        text: formatCrewReply({ thread, text: submitted.text }),
        crewNote: { threadId: thread.id, kind: "reply" },
      }),
    });
    setSending(false);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not send to FirstMate"),
        errorDisplayMessage(error, m) ?? gt("Please try again."),
      );
      return;
    }
    if (getComposerDraftSnapshot(draftKey).text === submitted.text) clearComposerDraft(draftKey);
    setSent(true);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };
  const send = async () => {
    if (!canSend || inFlight.current) return;
    inFlight.current = true;
    // `finally` on the promise: the React Compiler does not compile a `try` without a `catch`.
    await deliver().finally(() => {
      inFlight.current = false;
    });
  };

  const action = hasContent ? (
    <ComposerActionButton
      size={chrome.controlSize}
      accessibilityLabel={sending ? gt("Sending to FirstMate") : gt("Send to FirstMate")}
      icon="arrow.up"
      variant="primary"
      disabled={!canSend}
      onPress={() => void send()}
    />
  ) : props.canStopThread ? (
    <ComposerActionButton
      size={chrome.controlSize}
      accessibilityLabel={gt("Stop agent")}
      icon="stop.fill"
      variant="danger"
      disabled={!props.canOperateThread}
      onPress={props.onStopThread}
    />
  ) : props.onResumeQueue !== null ? (
    <ComposerActionButton
      size={chrome.controlSize}
      accessibilityLabel={gt("Resume thread")}
      icon="play"
      disabled={!props.canOperateThread}
      onPress={() => void props.onResumeQueue?.()}
    />
  ) : (
    <ComposerActionButton
      size={chrome.controlSize}
      accessibilityLabel={gt("Send to FirstMate")}
      icon="arrow.up"
      variant="primary"
      disabled
      onPress={() => undefined}
    />
  );
  const contextWindow = props.contextWindow;
  const contextPercentage = contextWindow
    ? formatContextWindowPercentage(contextWindow.usedPercentage)
    : null;
  const contextRing = contextWindow ? (
    <ComposerInlineControl
      size={chrome.controlSize}
      static
      iconOnly
      showChevron={false}
      label={
        contextPercentage === null
          ? gt("Worker's context window, {tokens} tokens used", {
              tokens: formatTokens(contextWindow.usedTokens),
            })
          : gt("Worker's context window, {used} used", { used: contextPercentage })
      }
      renderIcon={(size) => (
        <ContextWindowRing usedPercentage={contextWindow.usedPercentage} size={size} />
      )}
    />
  ) : null;
  const dictationStart = (
    <ComposerDictationStartAction
      size={chrome.controlSize}
      state={voiceInput.state}
      isAvailable={voiceInput.isAvailable}
      disabled={locked || !props.canOperateThread}
      onStart={voiceInput.start}
      onCancel={voiceInput.cancel}
    />
  );

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange(event.nativeEvent.layout.height)}
      className={Platform.OS === "android" ? "bg-screen px-[12px]" : "px-[12px]"}
      style={{ paddingTop: 6, paddingBottom: props.bottomInset + COMPOSER_BOTTOM_GUTTER }}
    >
      <View
        className={
          Platform.OS === "android"
            ? "hidden"
            : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
        }
        pointerEvents="none"
      />
      <View className="w-full self-center" style={{ maxWidth: props.contentMaxWidth }}>
        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: chrome.borderRadius,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: chrome.paddingVertical,
          }}
        >
          <ComposerDictationError
            error={voiceInput.state.phase === "error" ? voiceInput.state.error : null}
            onDismiss={voiceInput.cancel}
          />
          <View onLayout={compactEditor.onRowLayout}>
            <ComposerDictationDraftContent
              className="flex-row items-end"
              compact
              hidden={dictating}
            >
              <View style={{ width: EDITOR_LEADING_INSET - 8 }} />
              <Animated.View
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  { minWidth: compactEditor.isExpanded ? 0 : INLINE_EDITOR_MIN_WIDTH },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              />
              {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
              <Animated.View
                style={[
                  compactEditor.editorStyle,
                  // iOS destroys a view under display: none; the editor would lose its focus and caret.
                  Platform.OS === "android" && dictating ? { display: "none" } : undefined,
                ]}
              >
                <ComposerEditor
                  ref={editorRef}
                  hidden={props.hidden}
                  draftKey={draftKey}
                  environmentId={thread.environmentId}
                  multiline
                  value={draft}
                  readOnly={locked}
                  selection={selection}
                  onChangeText={(text) => {
                    if (locked) return;
                    setSent(false);
                    changeDraft(text);
                  }}
                  onSelectionChange={setSelection}
                  placeholder={gt("Reply to FirstMate about this thread…")}
                  onFocus={() => {
                    setFocused(true);
                    props.onEditorFocusChange(true);
                  }}
                  onBlur={() => {
                    setFocused(false);
                    props.onEditorFocusChange(false);
                  }}
                  onSubmit={() => void send()}
                  submitTitle={gt("Send to FirstMate")}
                  {...compactEditor.editorProps}
                  textStyle={textStyle}
                />
              </Animated.View>
              <View
                className="min-w-0 shrink flex-row items-center"
                style={
                  compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined
                }
              >
                {contextRing}
                {dictationStart}
                {action}
              </View>
            </ComposerDictationDraftContent>
          </View>
          <Animated.View
            accessibilityElementsHidden={!dictating}
            collapsable={false}
            importantForAccessibility={dictating ? "auto" : "no-hide-descendants"}
            pointerEvents={dictating ? "auto" : "none"}
            style={{ position: "absolute", bottom: chrome.paddingVertical, left: 0, right: 0 }}
          >
            <ComposerDictationToolbar showsDictation={dictating} visible={dictating}>
              <ComposerToolbarRow
                paddingBottom={0}
                paddingHorizontal={0}
                paddingTop={0}
                style={{ gap: 0 }}
              >
                <ComposerDictationCancelAction
                  size={chrome.controlSize}
                  presentation={voicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={voiceInput.state.phase}
                  presentation={voicePresentation}
                />
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationPrimaryAction
                    size={chrome.controlSize}
                    state={voiceInput.state}
                    presentation={voicePresentation}
                    isAvailable={voiceInput.isAvailable}
                    disabled={locked}
                    onStart={voiceInput.start}
                    onConfirm={voiceInput.stop}
                    onCancel={voiceInput.cancel}
                  />
                </View>
              </ComposerToolbarRow>
            </ComposerDictationToolbar>
          </Animated.View>
        </ComposerSurface>
        {sent ? (
          <Text accessibilityLiveRegion="polite" className="pt-2 text-xs text-foreground-muted">
            {gt("Sent to FirstMate")}
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}
