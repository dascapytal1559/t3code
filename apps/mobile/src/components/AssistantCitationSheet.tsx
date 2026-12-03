import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH, type Citation } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { isFileCitation } from "@t3tools/shared/assistantCitations";
import { useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { T, useGT } from "gt-react-native";
import { Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  basename,
  fileRoutePathSegments,
  resolveWorkspaceRelativeFilePath,
} from "../features/files/filePath";
import { useOpenLinkedThread } from "../features/threads/useOpenLinkedThread";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { useSelectedThreadWorktree } from "../state/use-selected-thread-worktree";
import { useThreadSelection } from "../state/use-thread-selection";
import { AppText as Text } from "./ui/AppText";
import { ListActionRow } from "./ui/ListActionRow";
import { ListSection } from "./ui/ListSection";
import { Sheet } from "./ui/Sheet";

const CONTEXT_CHARS = 80;

function contextBefore(prefix: string) {
  const flat = prefix.replace(/\s+/g, " ");
  if (flat.length <= CONTEXT_CHARS) return flat.trimStart();
  const cut = flat.slice(-CONTEXT_CHARS);
  return `…${cut.slice(cut.indexOf(" ") + 1)}`;
}

function contextAfter(suffix: string) {
  const flat = suffix.replace(/\s+/g, " ");
  if (flat.length <= CONTEXT_CHARS) return flat.trimEnd();
  const cut = flat.slice(0, CONTEXT_CHARS);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** A quote's details: a passage of a reply or, in the fork, of a file. */
export function AssistantCitationSheet(props: {
  readonly citation: Citation;
  readonly onClose: () => void;
  readonly onRemove?: () => void;
  readonly onCommentChange?: (comment: string) => void;
  readonly canChangeComment?: (comment: string) => boolean;
}) {
  const gt = useGT();
  const openLinkedThread = useOpenLinkedThread();
  const insets = useSafeAreaInsets();
  const citation = props.citation;
  const navigation = useNavigation();
  // Fork: a file quote opens its file from the thread it sits in, at the first quoted line.
  const { selectedThread } = useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const file = isFileCitation(citation) ? citation : null;
  const reply = isFileCitation(citation) ? null : citation;
  const fileThread =
    file !== null && selectedThread?.environmentId === file.environmentId ? selectedThread : null;
  const [comment, setComment] = useState(citation.comment ?? "");
  const commentChanged = comment.trim() !== (citation.comment ?? "");
  const commentTooLong = commentChanged && props.canChangeComment?.(comment) === false;
  const close = () => {
    if (commentTooLong) return;
    if (props.onCommentChange && commentChanged) {
      props.onCommentChange(comment);
    }
    props.onClose();
  };
  return (
    <Sheet
      title={gt("Quote", { $context: "noun, a quoted passage" })}
      onClose={close}
      dismissDisabled={commentTooLong}
    >
      <ScrollView
        contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          gap: 24,
          paddingBottom: Math.max(20, insets.bottom),
        }}
      >
        <View className="flex-row gap-3 rounded-2xl bg-grouped-card p-4">
          <View className="w-1 rounded-full bg-primary" />
          {reply !== null ? (
            <Text selectable textRole="body" className="min-w-0 flex-1 text-foreground-muted">
              {contextBefore(reply.prefix)}
              <Text className="font-t3-medium text-foreground">{reply.text}</Text>
              {contextAfter(reply.suffix)}
            </Text>
          ) : file !== null ? (
            <View className="min-w-0 flex-1 gap-2">
              <Text selectable textRole="body" className="font-t3-medium text-foreground">
                {file.text}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
                {file.startLine === file.endLine
                  ? gt("{name} · line {line}", { name: basename(file.path), line: file.startLine })
                  : gt("{name} · lines {start}–{end}", {
                      name: basename(file.path),
                      start: file.startLine,
                      end: file.endLine,
                    })}
              </Text>
            </View>
          ) : null}
        </View>
        {props.onCommentChange ? (
          <ListSection title={gt("Comment", { $context: "noun" })}>
            <TextInput
              accessibilityLabel={gt("Comment on quote")}
              placeholder={gt("Add an optional comment…")}
              placeholderTextColorClassName="accent-foreground-muted"
              multiline
              maxLength={ASSISTANT_CITATION_MAX_COMMENT_LENGTH}
              value={comment}
              onChangeText={setComment}
              className="min-h-24 px-4 py-3 text-base text-foreground"
              style={{ textAlignVertical: "top" }}
            />
            {commentTooLong ? (
              <Text textRole="body" className="px-4 pb-3 text-foreground-muted">
                <T>
                  This comment makes the message too long to send. Shorten it to save and close.
                </T>
              </Text>
            ) : null}
          </ListSection>
        ) : citation.comment ? (
          <ListSection title={gt("Comment", { $context: "noun" })}>
            <Text selectable textRole="body" className="px-4 py-3 text-foreground">
              {citation.comment}
            </Text>
          </ListSection>
        ) : null}
        <ListSection>
          {reply !== null ? (
            <ListActionRow
              icon="arrow.up.right"
              label={gt("Go to message")}
              onPress={() => {
                if (commentTooLong) return;
                close();
                requestThreadMessageJump(scopedThreadKey(reply), reply.messageId);
                openLinkedThread(reply);
              }}
            />
          ) : file !== null && fileThread !== null ? (
            <ListActionRow
              icon="arrow.up.right"
              label={gt("Open file")}
              onPress={() => {
                if (commentTooLong) return;
                close();
                navigation.navigate("ThreadFile", {
                  environmentId: String(fileThread.environmentId),
                  threadId: String(fileThread.id),
                  // A file of the thread's workspace opens as one, so its header names the project.
                  path: fileRoutePathSegments(
                    resolveWorkspaceRelativeFilePath(selectedThreadCwd, file.path) ?? file.path,
                  ),
                  line: String(file.startLine),
                });
              }}
            />
          ) : null}
          <ListActionRow
            icon="doc.on.doc"
            label={gt("Copy quote")}
            onPress={() => copyTextWithHaptic(citation.text)}
          />
          {props.onRemove ? (
            <ListActionRow
              icon="trash"
              label={gt("Remove from draft")}
              tone="danger"
              onPress={props.onRemove}
            />
          ) : null}
        </ListSection>
      </ScrollView>
    </Sheet>
  );
}
