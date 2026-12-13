import { getBrowseDirectoryPath } from "@t3tools/client-runtime/state/projects";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { citedHtmlLines } from "@t3tools/shared/fileCitationLines";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { SelectionContext } from "../../lib/heldSelection";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { buildFileCitation } from "./fileCitation";
import type { FileCiteTarget } from "./FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveMarkdownFileLinkPath,
  resolveWorkspaceFilePath,
} from "./filePath";

/** Fork: an HTML page, whose rendered text can be cited (a PDF in the same viewer cannot). */
export const isCitableWebPage = (path: string): boolean => /\.html?$/i.test(path);

/** Fork: what a workspace page shown in the WebView may do; see "Cite from an HTML file". */
export interface DocumentWebActions {
  /** Cites the selected text; false keeps the selection. */
  readonly onCite: ((text: string, context: SelectionContext | null) => boolean) | null;
  /** Opens a link the page wrote to another file, while its screen is in front. */
  readonly onOpenFile: (href: string) => void;
}

/**
 * Fork: Cite for a workspace page, by its source's lines, and its file links opening in the file
 * viewer from the page's own folder, as a Markdown file's links open.
 */
export function useDocumentWebActions(props: {
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly relativePath: string;
  readonly threadId: ThreadId | null;
  readonly cite: FileCiteTarget | null;
  /** The page's whole source; null for a partial file, whose lines are not the file's. */
  readonly source: string | null;
}): DocumentWebActions {
  const gt = useGT();
  const navigation = useNavigation();
  const { cite, source } = props;
  const pageDirectory = getBrowseDirectoryPath(
    resolveWorkspaceFilePath(props.cwd, props.relativePath),
  );
  return {
    onCite:
      cite === null || source === null
        ? null
        : (text, context) => {
            if (text.trim().length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) {
              Dialog.alert(
                gt`Quote is too long`,
                gt`Select up to ${{ max: ASSISTANT_CITATION_MAX_TEXT_LENGTH.toLocaleString() }} characters to cite.`,
              );
              return false;
            }
            const citation = buildFileCitation({
              ...cite.file,
              lines: citedHtmlLines({ source, text, context }),
              text,
            });
            if (citation === null) return false;
            cite.onCite(citation, null);
            return true;
          },
    onOpenFile: (href) => {
      if (!navigation.isFocused()) return;
      const fileLink = resolveMarkdownLinkPresentation(href);
      if (fileLink.kind !== "file") return;
      const target = resolveMarkdownFileLinkPath(props.cwd, pageDirectory, fileLink.path);
      if (target === null) return;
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
    },
  };
}
