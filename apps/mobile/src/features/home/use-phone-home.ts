import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import { resolvePhoneHome, type PhoneHome } from "../../lib/phoneHome";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useCompactWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";

/** Fork: the phone home the user picked; no home until the preferences have loaded. */
export function usePhoneHome(): PhoneHome {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return resolvePhoneHome(
    AsyncResult.isSuccess(preferences) ? preferences.value.phoneHome : undefined,
  );
}

/**
 * Fork: whether this window runs without a home: an iPhone's single column with no home picked.
 * An iPad, a Duo and Android keep the tiles, as their navigation has no bottom nav to carry it.
 */
export function useNoHome() {
  const compact = useCompactWorkspaceTabs();
  return usePhoneHome() === "none" && compact;
}
