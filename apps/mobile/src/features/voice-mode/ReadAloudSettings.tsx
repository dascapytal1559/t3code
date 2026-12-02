import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { READ_ALOUD_SPEEDS, type ReadAloudSpeed } from "../../persistence/mobile-preferences";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { speechEngine } from "./activeSpeechEngine";
import {
  deviceLanguage,
  offeredVoices,
  pickDefaultVoice,
  speechRate,
  type SpeechVoice,
} from "./speechEngine";

const SPEED_LABEL: Record<ReadAloudSpeed, string> = {
  slow: msg("Slow", { $context: "reading speed" }),
  normal: msg("Normal", { $context: "reading speed" }),
  fast: msg("Fast", { $context: "reading speed" }),
  faster: msg("Faster", { $context: "reading speed" }),
};

const QUALITY_LABEL: Record<SpeechVoice["quality"], string> = {
  premium: msg("Premium", { $context: "voice quality" }),
  enhanced: msg("Enhanced", { $context: "voice quality" }),
  default: msg("Standard", { $context: "voice quality" }),
};

/** How messages are read aloud, by the Read aloud button and in voice mode. */
export function ReadAloudSettings() {
  const gt = useGT();
  const m = useMessages();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const { environments } = useEnvironments();
  const language = deviceLanguage();
  // Read once per visit: the list changes only when a voice is downloaded in iOS Settings.
  const [voices] = useState(() =>
    speechEngine ? offeredVoices(speechEngine.voices(), language) : [],
  );
  if (!speechEngine || !AsyncResult.isSuccess(preferences)) return null;
  const engine = speechEngine;
  const { readAloudVoice, readAloudSpeed = "normal", readAloudRewrite = false } = preferences.value;
  const chosen = voices.find((voice) => voice.id === readAloudVoice) ?? null;
  const automatic = pickDefaultVoice(voices, language);
  const canRewrite = environments.some(
    (environment) => environment.serverConfig?.environment.capabilities.spokenRewrite === true,
  );
  const preview = (voice: string | null, speed: ReadAloudSpeed) =>
    void engine
      .speak({
        id: "preview",
        text: gt("This is how your messages will sound."),
        voice,
        rate: speechRate(speed),
      })
      .catch(() => {});

  return (
    <>
      <SettingsSection title={gt("Read aloud voice")}>
        <ListChoiceRow
          label={gt("Automatic", { $context: "voice choice" })}
          description={
            automatic
              ? gt("The best voice on this phone: {name}", { name: automatic.name })
              : gt("The phone's standard voice")
          }
          selected={chosen === null}
          onPress={() => {
            void savePreferences({ transform: () => ({ readAloudVoice: undefined }) });
            preview(automatic?.id ?? null, readAloudSpeed);
          }}
        />
        {voices.map((voice) => (
          <ListChoiceRow
            key={voice.id}
            label={voice.name}
            description={`${m(QUALITY_LABEL[voice.quality])} · ${voice.language}`}
            separated
            selected={chosen?.id === voice.id}
            onPress={() => {
              void savePreferences({ readAloudVoice: voice.id });
              preview(voice.id, readAloudSpeed);
            }}
          />
        ))}
      </SettingsSection>
      <Text className="px-2 text-sm text-foreground-muted">
        {gt(
          "For a more natural voice, download an Enhanced or Premium one in the Settings app under Accessibility, Spoken Content (Read & Speak on some iOS versions), Voices. It appears here once downloaded.",
        )}
      </Text>
      <SettingsSection title={gt("Reading speed")}>
        {READ_ALOUD_SPEEDS.map((speed, index) => (
          <ListChoiceRow
            key={speed}
            label={m(SPEED_LABEL[speed])}
            separated={index > 0}
            selected={readAloudSpeed === speed}
            onPress={() => {
              void savePreferences({ readAloudSpeed: speed });
              preview(chosen?.id ?? automatic?.id ?? null, speed);
            }}
          />
        ))}
      </SettingsSection>
      <SettingsSection title={gt("Before reading")}>
        <SettingsSwitchRow
          label={gt("Rewrite for listening")}
          subtitle={
            canRewrite
              ? gt(
                  "Rewords long messages, and ones with lists, code or tables, for the ear before reading. Runs on the thread's environment with the model that cleans up dictation, and adds a few seconds.",
                )
              : gt("Needs an environment running a version of T3 Code that can reword messages.")
          }
          value={canRewrite && readAloudRewrite}
          disabled={!canRewrite}
          onValueChange={(value) => void savePreferences({ readAloudRewrite: value })}
        />
      </SettingsSection>
    </>
  );
}
