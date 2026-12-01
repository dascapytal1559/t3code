import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const navigate = vi.hoisted(() => vi.fn());

vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate }) }));
vi.mock("../../state/crew-thread", () => ({ useCrewThreadKeys: () => new Set(["env:worker"]) }));

import { useReviewCommentSelectionController } from "./useReviewCommentSelectionController";

it.each([
  { threadId: "plain", offered: true },
  { threadId: "worker", offered: false },
])("a line tap on $threadId's diff opens the comment sheet: $offered", ({ threadId, offered }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  navigate.mockReset();
  let controller: ReturnType<typeof useReviewCommentSelectionController> | undefined;
  const line = { id: "line", kind: "line", change: "add", content: "new", newLineNumber: 1 };
  const nativeReviewDiffData = {
    commentTargetsByRowId: new Map([["row", { filePath: "a.ts", lines: [line], lineIndex: 0 }]]),
    rowIdByCommentLineId: new Map([["line", "row"]]),
  } as never;
  const selectedSection = { id: "section", title: "Changes", diff: "diff" } as never;
  function Probe() {
    controller = useReviewCommentSelectionController({
      environmentId: EnvironmentId.make("env"),
      threadId: ThreadId.make(threadId),
      selectedSection,
      nativeReviewDiffData,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  const press = (gesture: "tap" | "longPress") =>
    act(() => controller!.onPressLine({ nativeEvent: { rowId: "row", gesture } } as never));

  press("longPress");
  expect(controller!.selectionAction === null).toBe(!offered);
  press("tap");
  expect(controller!.selectedRowIds.length > 0).toBe(offered);
  act(() => controller!.clearSelection());
  press("tap");
  expect(navigate).toHaveBeenCalledTimes(offered ? 1 : 0);
  act(() => controller!.clearSelection());
  act(() => root.unmount());
});
