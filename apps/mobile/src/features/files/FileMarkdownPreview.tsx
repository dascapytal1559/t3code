import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type EnvironmentId,
  type FileCitation,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveMobileMarkdownMediaSource } from "../../lib/markdownMediaSource";
import { getBrowseDirectoryPath } from "@t3tools/client-runtime/state/projects";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { useGT } from "gt-react-native";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { View, type ViewInstance } from "react-native";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import {
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  splitMarkdown,
  withMarkdownDefinitions,
} from "@t3tools/shared/markdownChunks";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { RefreshControl } from "../../components/ui/RefreshControl";

import * as Dialog from "../../components/ui/Dialog";
import type { HeldSelection, SelectionContext } from "../../lib/heldSelection";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import {
  useHeldFileCiteSelection,
  type CitedFile,
  type HeldCiteSelection,
} from "../../state/pending-cite";
import { resolveNativeMarkdownTypography } from "../../lib/appearancePreferences";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import {
  ThreadMarkdownImage,
  ThreadMarkdownImageView,
  ThreadMarkdownImageUnavailable,
} from "../threads/ThreadMarkdownImage";
import { ThreadMarkdownVideo } from "../threads/ThreadMarkdownVideo";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import { AppText as Text } from "../../components/ui/AppText";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  SelectableMarkdownText,
  type MarkdownImageRenderer,
  type NativeMarkdownTextStyle,
} from "../../native/SelectableMarkdownText";
import {
  fileRoutePathSegments,
  resolveMarkdownFileLinkPath,
  resolveWorkspaceFilePath,
} from "./filePath";
import { buildFileCitation, citedSourceLines, splitSourceLines } from "./fileCitation";
import { SourceFileSurface } from "./SourceFileSurface";

// Clear space kept between a cited passage and what is docked under it.
const CITED_PASSAGE_MARGIN = 16;

/** Fork: where a passage selected in the rendered page is cited: the thread's open quote. */
export interface FileCiteTarget {
  readonly threadKey: string;
  readonly file: CitedFile;
  readonly onCite: (citation: FileCitation, held: HeldCiteSelection | null) => void;
}

interface MarkdownPreviewStyles {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

export function useMarkdownPreviewStyles(): MarkdownPreviewStyles {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const body = theme["--color-md-body"];
  const strong = theme["--color-md-strong"];
  const link = theme["--color-md-link"];
  const blockquoteBorder = theme["--color-md-blockquote-border"];
  const codeBackground = theme["--color-md-code-bg"];
  const codeText = theme["--color-md-code-text"];
  const horizontalRule = theme["--color-md-hr"];
  const regularFontFamily = fontFamilies.regular;
  const boldFontFamily = fontFamilies.bold;

  return {
    nativeTextStyle: {
      color: body,
      strongColor: strong,
      mutedColor: body,
      linkColor: link,
      inlineCodeColor: codeText,
      codeColor: codeText,
      codeBackgroundColor: codeBackground,
      codeBlockBackgroundColor: codeBackground,
      fileTextColor: codeText,
      quoteMarkerColor: blockquoteBorder,
      dividerColor: horizontalRule,
      fontSize: nativeMarkdownTypography.fontSize,
      lineHeight: nativeMarkdownTypography.lineHeight,
      headingFontSizes: nativeMarkdownTypography.headingFontSizes,
      fontFamily: regularFontFamily,
      headingFontFamily: boldFontFamily,
      boldFontFamily,
      monoFontFamily,
    },
  };
}

export function FileMarkdownPreview(props: {
  readonly cwd: string;
  readonly captured?: boolean;
  readonly environmentId: EnvironmentId;
  readonly markdown: string;
  readonly relativePath: string;
  readonly threadId: ThreadId | null;
  readonly onRefresh?: () => Promise<void> | void;
  /** Fork: offers Cite on selected text and keeps the cited passage marked. */
  readonly cite?: FileCiteTarget | null;
  /** Fork: room at the foot of the page for what is docked over it. */
  readonly bottomInset?: number;
}) {
  const navigation = useNavigation();
  const cite = props.cite ?? null;
  const heldCite = useHeldFileCiteSelection(cite?.threadKey ?? null, cite?.file ?? null);
  const listRef = useRef<LegendListRef>(null);
  const pageRef = useRef<ViewInstance>(null);
  // What is docked over the page rides the keyboard up, so both cover its foot.
  const keyboardHeight = useKeyboardState((keyboard) => (keyboard.isVisible ? keyboard.height : 0));
  const covered = props.bottomInset ? props.bottomInset + keyboardHeight : 0;
  // The mark on a cited passage and the room under it change without the pieces changing.
  const pieceState = useMemo(() => ({ heldCite, covered }), [heldCite, covered]);
  const gt = useGT();
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [expandedFile, setExpandedFile] = useState<FilePreviewSource | null>(null);
  const [expandedVideo, setExpandedVideo] = useState<VideoPreviewSource | null>(null);
  const handlePullToRefresh = async () => {
    if (!props.onRefresh) {
      return;
    }
    setIsPullRefreshing(true);
    // RefreshControl only needs the spinner cleared; the caller surfaces its own errors.
    await settlePromise(async () => props.onRefresh?.());
    setIsPullRefreshing(false);
  };
  const markdownDirectory = getBrowseDirectoryPath(
    resolveWorkspaceFilePath(props.cwd, props.relativePath),
  );
  const renderImage: MarkdownImageRenderer = (image) => {
    const media = resolveMobileMarkdownMediaSource(image.href, {
      threadId: props.threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      imageEmbed: true,
    });
    const preview = resolveMarkdownMediaPreview(image.href, {
      environmentId: props.environmentId,
      threadId: props.threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      captured: props.captured,
      imageEmbed: true,
    });
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (preview && preview.kind !== "image" && preview.kind !== "video") ||
      (!props.captured && fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        preview?.source.name ?? (fileLink.kind === "file" ? fileLink.label : gt("Open file"));
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={gt("Open {name}", { name })}
          onPress={() => openMedia(image.href, true)}
          style={{ color: styles.nativeTextStyle.linkColor }}
        >
          {name}
        </Text>
      );
    }
    if (media?.access === "direct") {
      if (media.kind === "video") {
        return (
          <ThreadMarkdownVideo
            source={{
              type: "media",
              name: media.name,
              mimeType: media.mimeType,
              uri: normalizeNativeMarkdownUrl(media.uri),
              actionsSource: preview?.source.actionsSource,
            }}
            thumbnailVisible
          />
        );
      }
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(media.uri)}
          sourceKey={media.uri}
          unavailable={false}
          alt={image.alt}
          format={media.mimeType === "image/svg+xml" ? "svg" : undefined}
          actionsSource={preview?.source.actionsSource}
          onPressPreview={setExpandedFile}
        />
      );
    }
    if (props.captured || media === null || media.access === "unavailable") {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    if (media.kind === "video") {
      return preview?.kind === "video" ? (
        <ThreadMarkdownVideo source={preview.source} thumbnailVisible />
      ) : (
        <ThreadMarkdownImageUnavailable alt={image.alt} />
      );
    }
    return (
      <ThreadMarkdownImage
        environmentId={props.environmentId}
        resource={media.resource}
        alt={image.alt}
        srcFragment={media.srcFragment}
        actionsSource={preview?.source.actionsSource}
        onPressPreview={setExpandedFile}
      />
    );
  };
  const styles = useMarkdownPreviewStyles();
  const resolveImageSource = useMarkdownImageSource({
    environmentId: props.environmentId,
    threadId: props.threadId,
    workspaceRoot: markdownDirectory,
    captured: props.captured,
  });
  const openMedia = (href: string, imageEmbed = false) => {
    const media = resolveMarkdownMediaPreview(href, {
      environmentId: props.environmentId,
      threadId: props.threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      captured: props.captured,
      imageEmbed,
    });
    if (!media || media.kind === "file") {
      const fileLink = resolveMarkdownLinkPresentation(href);
      if (props.captured || fileLink.kind !== "file") return false;
      const target = resolveMarkdownFileLinkPath(props.cwd, markdownDirectory, fileLink.path);
      if (target === null) return false;
      const params = {
        environmentId: String(props.environmentId),
        path: fileRoutePathSegments(target),
        ...(fileLink.line ? { line: String(fileLink.line) } : {}),
      };
      if (props.threadId) {
        navigation.navigate("ThreadFile", { ...params, threadId: String(props.threadId) });
      } else {
        navigation.dispatch(StackActions.push("NewTaskFile", { ...params, cwd: props.cwd }));
      }
      return true;
    }
    if (media.kind === "video") setExpandedVideo(media.source);
    else setExpandedFile(media.source);
    return true;
  };
  const onImagePress = (href: string) => {
    openMedia(href, true);
  };
  const onLinkPress = (href: string) => {
    if (!openMedia(href)) void tryOpenWebLink(href, "markdown-link");
  };

  const refreshControl = props.onRefresh ? (
    <RefreshControl refreshing={isPullRefreshing} onRefresh={() => void handlePullToRefresh()} />
  ) : undefined;
  const renderMarkdown = (
    markdown: string,
    citing?: {
      readonly onCiteText: (
        text: string,
        held: HeldSelection | null,
        context: SelectionContext | null,
      ) => void;
      readonly heldSelection: HeldSelection | null;
    },
  ) => (
    <SelectableMarkdownText
      markdown={markdown}
      onCiteText={citing?.onCiteText}
      heldSelection={citing?.heldSelection}
      fileEmbedLabel={(href) =>
        markdownFileEmbedLabel(
          href,
          {
            environmentId: props.environmentId,
            threadId: props.threadId ?? undefined,
            workspaceRoot: markdownDirectory,
            captured: props.captured,
          },
          false,
        )
      }
      onLinkPress={onLinkPress}
      renderImage={renderImage}
      resolveImageSource={resolveImageSource}
      onImagePress={onImagePress}
      textStyle={styles.nativeTextStyle}
    />
  );
  const modals = (
    <>
      <FilePreviewModal source={expandedFile} onRequestClose={() => setExpandedFile(null)} />
      <VideoPreviewModal source={expandedVideo} onRequestClose={() => setExpandedVideo(null)} />
    </>
  );
  const markdown = maskMarkdownFrontmatter(props.markdown);

  // Only chunks near the viewport mount, so only they pay for the JS rewrites and native parse.
  const { chunks, definitions } = splitMarkdown(markdown);
  if (chunks.some((chunk) => chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS)) {
    return (
      <SourceFileSurface
        contents={props.markdown}
        path={props.relativePath}
        onRefresh={props.onRefresh}
      />
    );
  }
  // Fork: a piece is cited by the file lines it was cut from, so each knows where it starts.
  const citeChunk =
    cite === null
      ? null
      : (
          index: number,
          text: string,
          held: HeldSelection | null,
          context: SelectionContext | null,
        ) => {
          const chunk = chunks[index];
          if (!chunk || !text.trim()) return;
          if (text.trim().length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) {
            Dialog.alert(
              gt("Quote is too long"),
              gt("Select up to {max} characters to cite.", {
                max: ASSISTANT_CITATION_MAX_TEXT_LENGTH.toLocaleString(),
              }),
            );
            return;
          }
          const firstLine =
            1 + chunks.slice(0, index).reduce((lines, earlier) => lines + earlier.lines, 0);
          const citation = buildFileCitation({
            ...cite.file,
            lines: citedSourceLines({
              lines: splitSourceLines(chunk.text),
              firstLine,
              text,
              context,
            }),
            text,
          });
          if (citation === null) return;
          cite.onCite(
            citation,
            held ? { ...held, path: String(index), markdown: chunk.text } : null,
          );
        };
  return (
    <View ref={pageRef} className="flex-1 bg-sheet">
      <LegendList
        ref={listRef}
        renderScrollComponent={NativeScrollView}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={refreshControl}
        data={chunks}
        extraData={pieceState}
        keyExtractor={(_chunk, index) => String(index)}
        estimatedItemSize={
          (styles.nativeTextStyle.lineHeight *
            chunks.reduce((lines, chunk) => lines + chunk.lines, 0)) /
          chunks.length
        }
        recycleItems={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 18,
          paddingBottom: 18 + covered,
        }}
        ItemSeparatorComponent={ChunkSeparator}
        renderItem={({ item, index }) => {
          const held =
            heldCite?.path === String(index) && heldCite.markdown === item.text ? heldCite : null;
          return (
            <MarkdownPiece held={held} covered={covered} pageRef={pageRef} listRef={listRef}>
              {renderMarkdown(
                withMarkdownDefinitions(item.text, definitions),
                citeChunk
                  ? {
                      onCiteText: (text, selection, context) =>
                        citeChunk(index, text, selection, context),
                      heldSelection: held,
                    }
                  : undefined,
              )}
            </MarkdownPiece>
          );
        }}
      />
      {modals}
    </View>
  );
}

/**
 * Fork: one piece of the page. While it holds the cited passage, it keeps that passage clear of
 * what is docked over the page's foot, so the quote's box never hides what it quotes.
 */
function MarkdownPiece(props: {
  readonly held: HeldSelection | null;
  /** How much of the page's foot is covered. */
  readonly covered: number;
  readonly pageRef: RefObject<ViewInstance | null>;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly children: ReactNode;
}) {
  const { held, covered, pageRef, listRef } = props;
  const pieceRef = useRef<ViewInstance>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list so the box docked over the page never hides the passage it quotes
  useEffect(() => {
    const page = pageRef.current;
    const piece = pieceRef.current;
    if (held === null || covered === 0 || page === null || piece === null) return;
    page.measureInWindow((_x, pageTop, _width, pageHeight) => {
      piece.measureInWindow((_pieceX, pieceTop) => {
        const passageBottom =
          pieceTop + Math.max(...held.rects.map((rect) => rect.y + rect.height));
        const hidden = passageBottom + CITED_PASSAGE_MARGIN - (pageTop + pageHeight - covered);
        const list = listRef.current;
        if (hidden <= 0 || list === null) return;
        void list.scrollToOffset({ offset: list.getState().scroll + hidden, animated: true });
      });
    });
  }, [held, covered, pageRef, listRef]);
  return (
    <View ref={pieceRef} className="mx-auto w-full max-w-[760px]">
      {props.children}
    </View>
  );
}

function ChunkSeparator() {
  return <View className="h-5" />;
}
