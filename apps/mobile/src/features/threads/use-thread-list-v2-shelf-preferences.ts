import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useThreadListV2ShelfPreferences() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  // Fork: upstream's Snoozed shelf preference holds the Scheduled shelf.
  const scheduledShelfExpanded =
    loaded && preferencesResult.value.threadListSnoozedShelfExpanded === true;
  const parkedShelfExpanded =
    loaded && preferencesResult.value.threadListParkedShelfExpanded === true;
  const workingShelfEnabled = loaded && preferencesResult.value.workingShelfEnabled !== false;
  const workingShelfExpanded =
    loaded && preferencesResult.value.threadListWorkingShelfExpanded === true;
  const workersExpanded = loaded && preferencesResult.value.threadListWorkersExpanded === true;
  const boringSidebarEnabled = loaded && preferencesResult.value.boringSidebarEnabled === true;
  const collapsedFolders = loaded
    ? preferencesResult.value.threadListCollapsedProjectFolders
    : null;
  const collapsedProjectFolderKeys = useMemo(
    () => new Set(collapsedFolders ?? []),
    [collapsedFolders],
  );

  // Transforms read optimistic state so same-frame presses toggle twice.
  const toggleScheduledShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSnoozedShelfExpanded: current.threadListSnoozedShelfExpanded !== true,
      }),
    });
  };
  const toggleParkedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListParkedShelfExpanded: current.threadListParkedShelfExpanded !== true,
      }),
    });
  };
  const toggleWorkingShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkingShelfExpanded: current.threadListWorkingShelfExpanded !== true,
      }),
    });
  };
  const toggleProjectFolder = (folderKey: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.threadListCollapsedProjectFolders ?? []);
        if (!next.delete(folderKey)) next.add(folderKey);
        return { threadListCollapsedProjectFolders: [...next] };
      },
    });
  };
  const toggleWorkers = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkersExpanded: current.threadListWorkersExpanded !== true,
      }),
    });
  };

  return {
    loaded,
    workersExpanded,
    toggleWorkers,
    scheduledShelfExpanded,
    parkedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    boringSidebarEnabled,
    collapsedProjectFolderKeys,
    toggleScheduledShelf,
    toggleParkedShelf,
    toggleWorkingShelf,
    toggleProjectFolder,
  } as const;
}
