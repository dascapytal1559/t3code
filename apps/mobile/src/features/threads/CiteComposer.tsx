import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  INLINE_EDITOR_MIN_WIDTH,
  useCompactComposerEditor,
  useComposerChrome,
  useComposerDock,
  useComposerTextStyle,
} from "../../components/ComposerSurface";
import { ComposerActionButton, ComposerToolbarRow } from "../../components/ComposerToolbar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { citeCommentVoiceKey } from "../../state/cite-comment-voice-key";
import {
  readPendingCite,
  setPendingCiteComment,
  usePendingCiteComment,
} from "../../state/pending-cite";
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

const CITE_BORDER_WIDTH = 2;

/**
 * Fork: the composer while a quote is being cited: its comment, delete where the attachment
 * button sits, dictation, and a tick where Send sits. Its border wears the colour that marks
 * the quote. It does not take the keyboard until tapped: that would push the quote off screen.
 */
export function CiteComposer(props: {
  readonly threadKey: string;
  readonly threadTitle: string;
  readonly environmentId: EnvironmentId;
  readonly hidden: boolean;
  readonly bottomInset: number;
  readonly contentMaxWidth?: number;
  readonly onHeightChange: (height: number) => void;
  readonly onEditorFocusChange: (focused: boolean) => void;
  /** `keepKeyboard` when the comment editor has it, so the draft's editor can take it over. */
  readonly onFinalize: (keepKeyboard: boolean) => void;
  readonly onDelete: () => void;
}) {
  const { threadKey } = props;
  const editorRef = useRef<ComposerEditorHandle>(null);
  const gt = useGT();
  const comment = usePendingCiteComment(threadKey);
  const changeComment = (text: string) => setPendingCiteComment(threadKey, text);
  const voiceKey = citeCommentVoiceKey(threadKey);
  const [localSelection, setLocalSelection] = useState({ ownerKey: voiceKey, start: 0, end: 0 });
  const selection = resolveComposerMenuSelection({
    draftMessage: comment,
    ownerKey: voiceKey,
    inserted: null,
    local: localSelection,
  });
  const setSelection = (next: { start: number; end: number }) =>
    setLocalSelection({ ownerKey: voiceKey, ...next });
  const bodyText = useComposerTextRole();
  const textStyle = useComposerTextStyle(bodyText);
  const chrome = useComposerChrome();
  const dock = useComposerDock();
  const { scale } = useAndroidControlSizing();
  const [focused, setFocused] = useState(false);
  const compactEditor = useCompactComposerEditor(
    bodyText,
    comment.length > 0,
    Platform.OS === "ios" && focused,
  );
  const voiceInput = useVoiceInputController({
    ownerKey: voiceKey,
    label: props.threadTitle,
    readDraftMessage: () => readPendingCite(threadKey)?.comment ?? null,
    selection,
    hidden: props.hidden,
    onChangeDraftMessage: changeComment,
    onChangeSelection: setSelection,
  });
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
  );
  const dictating = voicePresentation.statusKind === "active";
  const locked = voiceInput.blocksSubmission;
  const finalize = async () => {
    if (locked) return;
    await editorRef.current?.flushPendingInput();
    props.onFinalize(focused);
  };

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange(event.nativeEvent.layout.height)}
      className={Platform.OS === "android" ? "bg-screen" : undefined}
      style={{
        paddingHorizontal: dock.paddingHorizontal,
        paddingTop: dock.paddingTop,
        paddingBottom: props.bottomInset + COMPOSER_BOTTOM_GUTTER,
      }}
    >
      <View
        className={
          Platform.OS === "android" || dock.inSlab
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
              <Pressable
                accessibilityLabel={gt`Delete quote`}
                accessibilityRole="button"
                className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70"
                onPress={props.onDelete}
              >
                <SymbolView
                  name="trash"
                  size={Math.round((chrome.usesLargeControls ? 22 : 18) * scale)}
                  weight="regular"
                  tintColorClassName="accent-danger-foreground"
                  type="monochrome"
                />
              </Pressable>
              <Animated.View
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  { minWidth: compactEditor.isExpanded ? 0 : INLINE_EDITOR_MIN_WIDTH },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              />
              {/* TalkBack orders siblings by position; outside this row the editor reads after the tick. */}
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
                  environmentId={props.environmentId}
                  multiline
                  value={comment}
                  readOnly={locked}
                  selection={selection}
                  onChangeText={(text) => {
                    if (!locked) changeComment(text);
                  }}
                  onSelectionChange={setSelection}
                  placeholder={gt`Add an optional comment…`}
                  onFocus={() => {
                    setFocused(true);
                    props.onEditorFocusChange(true);
                  }}
                  onBlur={() => {
                    setFocused(false);
                    props.onEditorFocusChange(false);
                  }}
                  onSubmit={() => void finalize()}
                  submitTitle={gt`Add quote to draft`}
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
                <ComposerDictationStartAction
                  size={chrome.controlSize}
                  state={voiceInput.state}
                  isAvailable={voiceInput.isAvailable}
                  disabled={locked}
                  onStart={voiceInput.start}
                  onCancel={voiceInput.cancel}
                />
                <ComposerActionButton
                  size={chrome.controlSize}
                  accessibilityLabel={gt`Add quote to draft`}
                  icon="checkmark"
                  variant="primary"
                  disabled={locked}
                  onPress={() => void finalize()}
                />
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
          {/* Drawn over the surface, not as its border, so the row keeps the composer's own insets.
            The colour is the one HeldSelectionMarks fills the quote with. */}
          <View
            pointerEvents="none"
            className="border-focus"
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: chrome.borderRadius,
                borderCurve: "circular",
                borderWidth: CITE_BORDER_WIDTH,
              },
            ]}
          />
        </ComposerSurface>
      </View>
    </Animated.View>
  );
}
