import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useThreadListV2ShelfPreferences() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  const snoozedShelfExpanded =
    loaded && preferencesResult.value.threadListSnoozedShelfExpanded === true;
  const workingShelfEnabled = loaded && preferencesResult.value.workingShelfEnabled !== false;
  const workingShelfExpanded =
    loaded && preferencesResult.value.threadListWorkingShelfExpanded === true;
  const expandedCrew = loaded ? preferencesResult.value.threadListExpandedCrew : undefined;
  const expandedCrewKeys = useMemo(() => new Set(expandedCrew), [expandedCrew]);

  // Transforms read optimistic state so same-frame presses toggle twice.
  const toggleSnoozedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSnoozedShelfExpanded: current.threadListSnoozedShelfExpanded !== true,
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

  const toggleCrew = (coordinatorKey: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const expanded = current.threadListExpandedCrew ?? [];
        return {
          threadListExpandedCrew: expanded.includes(coordinatorKey)
            ? expanded.filter((key) => key !== coordinatorKey)
            : [...expanded, coordinatorKey],
        };
      },
    });
  };

  return {
    loaded,
    expandedCrewKeys,
    toggleCrew,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    toggleSnoozedShelf,
    toggleWorkingShelf,
  } as const;
}
