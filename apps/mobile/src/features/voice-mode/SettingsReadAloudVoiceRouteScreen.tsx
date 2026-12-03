import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, EnvironmentSpeechVoice } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { speechEngine } from "./activeSpeechEngine";
import { ENVIRONMENT_VOICE_SAMPLE, useEnvironmentVoice } from "./environmentVoice";
import { EnvironmentVoiceGroups } from "./VoiceChoices";

/** Picks which of an environment's voices reads aloud. Choosing one plays it. */
export function SettingsReadAloudVoiceRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environmentId } = route.params;
  const { environments } = useEnvironments();
  const label =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt("This environment");
  const { status } = useEnvironmentVoice(environmentId, label);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const selected =
    (AsyncResult.isSuccess(preferences)
      ? preferences.value.readAloudEnvironmentVoice
      : undefined) ?? status?.defaultVoiceId;
  const choose = (voice: EnvironmentSpeechVoice) =>
    void savePreferences(
      voice.id === status?.defaultVoiceId
        ? { transform: () => ({ readAloudEnvironmentVoice: undefined }) }
        : { readAloudEnvironmentVoice: voice.id },
    )
      .then(() =>
        speechEngine?.speak({
          id: "preview",
          text: ENVIRONMENT_VOICE_SAMPLE,
          environmentId,
          agent: null,
        }),
      )
      .catch(() => {});

  return (
    <SettingsScreen title={gt("Voice", { $context: "the voice that reads aloud" })}>
      {status?.state === "ready" ? (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-3 px-screen-edge pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          <EnvironmentVoiceGroups
            voices={status.voices}
            defaultVoiceId={status.defaultVoiceId}
            selectedId={selected ?? null}
            onChoose={choose}
          />
        </ScrollView>
      ) : (
        <EmptyState
          title={gt("No voices to choose from")}
          detail={gt("{environment} is not connected, or its voice model is not downloaded.", {
            environment: label,
          })}
        />
      )}
    </SettingsScreen>
  );
}
