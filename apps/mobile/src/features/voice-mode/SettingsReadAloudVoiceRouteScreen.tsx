import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, EnvironmentSpeechVoice } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyState } from "../../components/ui/EmptyState";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { speechEngine } from "./activeSpeechEngine";
import { ENVIRONMENT_VOICE_SAMPLE, useEnvironmentVoice } from "./environmentVoice";

/** The voices in the order they are offered: by accent, with the storybook characters last. */
const GROUPS: ReadonlyArray<{ readonly locale: string; readonly title: string }> = [
  { locale: "en-gb", title: msg("British") },
  { locale: "en-us", title: msg("American") },
  { locale: "character", title: msg("Characters", { $context: "storybook character voices" }) },
];

/** Picks which of an environment's voices reads aloud. Choosing one plays it. */
export function SettingsReadAloudVoiceRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const gt = useGT();
  const m = useMessages();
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
        }),
      )
      .catch(() => {});
  const known = new Set(GROUPS.map((group) => group.locale));
  // The environment's default leads its group: it is the voice in use until another is chosen.
  const voices = [...(status?.voices ?? [])].sort(
    (a, b) => Number(b.id === status?.defaultVoiceId) - Number(a.id === status?.defaultVoiceId),
  );
  const groups = [
    ...GROUPS.map((group) => ({
      title: m(group.title),
      voices: voices.filter((voice) => voice.locale === group.locale),
    })),
    {
      title: gt("Other voices"),
      voices: voices.filter((voice) => !known.has(voice.locale)),
    },
  ].filter((group) => group.voices.length > 0);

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
          {groups.map((group) => (
            <SettingsSection key={group.title} title={group.title}>
              {group.voices.map((voice, index) => (
                <ListChoiceRow
                  key={voice.id}
                  label={voice.name}
                  description={voice.description}
                  separated={index > 0}
                  selected={voice.id === selected}
                  onPress={() => choose(voice)}
                />
              ))}
            </SettingsSection>
          ))}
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
