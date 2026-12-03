import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import { resolveHomeStyle, type HomeStyle } from "../../lib/homeStyle";
import { mobilePreferencesAtom } from "../../state/preferences";

/** Fork: how the phone home draws its agents; the tiles until the preferences have loaded. */
export function useHomeStyle(): HomeStyle {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return resolveHomeStyle(
    AsyncResult.isSuccess(preferences) ? preferences.value.homeStyle : undefined,
  );
}
