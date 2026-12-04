import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { speechModelDownloadPercent } from "@t3tools/shared/speech";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRow } from "../../components/ui/ListRow";
import { SliderRow } from "../../components/ui/SliderRow";
import { formatBytes } from "../../lib/formatBytes";
import { READ_ALOUD_SPEEDS, type ReadAloudSpeed } from "../../persistence/mobile-preferences";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { ACTION_BUTTON_WINDOW, voiceModeActionButtonWindow } from "./actionButtonWindow";
import { phoneVoices, speechEngine } from "./activeSpeechEngine";
import { ENVIRONMENT_VOICE_SAMPLE, useEnvironmentVoice } from "./environmentVoice";
import { voiceModeMicrophone } from "./replyRecorder";
import { deviceLanguage, offeredVoices, pickDefaultVoice } from "./speechEngine";
import { PhoneVoiceRows } from "./VoiceChoices";

const SPEED_LABEL: Record<ReadAloudSpeed, string> = {
  slow: msg("Slow", { $context: "reading speed" }),
  normal: msg("Normal", { $context: "reading speed" }),
  fast: msg("Fast", { $context: "reading speed" }),
  faster: msg("Faster", { $context: "reading speed" }),
};

/** One environment's own voice: its model's download, and which of its voices reads. */
function EnvironmentVoiceSection(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly voiceId: string | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const voice = useEnvironmentVoice(props.environmentId, props.label);
  const { status } = voice;
  const title = gt("Voice on {environment}", { environment: props.label });
  if (!voice.connection || !status) {
    return (
      <SettingsSection title={title}>
        <ListActionRow
          label={gt("Voice model")}
          description={
            !voice.connection
              ? gt("Not connected. This phone's voice reads aloud until it is.")
              : voice.loading
                ? gt("Checking…")
                : gt("Could not be checked")
          }
          disabled
          onPress={() => {}}
        />
      </SettingsSection>
    );
  }
  if (status.state !== "ready") {
    return (
      <SettingsSection title={title}>
        <ListActionRow
          label={
            voice.transferring ? status.model : gt("Download {model}", { model: status.model })
          }
          description={
            status.state === "verifying"
              ? gt("Checking the download…")
              : voice.transferring
                ? gt("Downloading · {percent}%", {
                    percent: speechModelDownloadPercent(status.downloaded ?? 0, status.size),
                  })
                : voice.canManage
                  ? gt("{size}. This phone's voice reads aloud until it is downloaded.", {
                      size: formatBytes(status.size),
                    })
                  : gt("Not downloaded, and this connection can't change settings there.")
          }
          loading={voice.transferring}
          disabled={!voice.canManage}
          onPress={voice.download}
        />
      </SettingsSection>
    );
  }
  const chosen =
    status.voices.find((candidate) => candidate.id === props.voiceId) ??
    status.voices.find((candidate) => candidate.id === status.defaultVoiceId);
  return (
    <SettingsSection title={title}>
      <ListRow
        label={gt("Voice", { $context: "the voice that reads aloud" })}
        detail={chosen?.name}
        onPress={() =>
          navigation.navigate("SettingsReadAloudVoice", { environmentId: props.environmentId })
        }
      />
      {voice.canManage ? (
        <View className="border-t border-border-subtle">
          <ListActionRow
            tone="danger"
            label={gt("Remove {model}", { model: status.model })}
            description={formatBytes(status.size)}
            loading={voice.busy === "remove"}
            onPress={voice.remove}
          />
        </View>
      ) : null}
    </SettingsSection>
  );
}

/** How messages are read aloud, by the Read aloud button and in voice mode. */
export function ReadAloudSettings() {
  const gt = useGT();
  const m = useMessages();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const { environments } = useEnvironments();
  const language = deviceLanguage();
  // Read once per visit: the list changes only when a voice is downloaded in iOS Settings.
  const [voices] = useState(() => offeredVoices(phoneVoices(), language));
  if (!speechEngine || !AsyncResult.isSuccess(preferences)) return null;
  const engine = speechEngine;
  const {
    readAloudVoice,
    readAloudSource,
    readAloudEnvironmentVoice,
    readAloudSpeed = "normal",
    readAloudRewrite = false,
    readAloudWakeUps = false,
    voiceModeCuesMuted = false,
  } = preferences.value;
  const microphone = voiceModeMicrophone(preferences.value);
  const actionButtonWindow = voiceModeActionButtonWindow(preferences.value);
  const chosen = voices.find((voice) => voice.id === readAloudVoice) ?? null;
  const automatic = pickDefaultVoice(voices, language);
  const voiced = environments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.speechSynthesis === true,
  );
  const source = voiced.length > 0 ? (readAloudSource ?? "environment") : "phone";
  const canRewrite = environments.some(
    (environment) => environment.serverConfig?.environment.capabilities.spokenRewrite === true,
  );
  // Spoken once the change is saved: the engine reads the saved settings for each utterance.
  const preview = (saved: Promise<unknown>, environmentId: EnvironmentId | null) =>
    void saved
      .then(() =>
        engine.speak({
          id: "preview",
          text:
            environmentId === null
              ? gt("This is how your messages will sound.")
              : ENVIRONMENT_VOICE_SAMPLE,
          environmentId,
          agent: null,
        }),
      )
      .catch(() => {});
  const previewEnvironment = source === "environment" ? (voiced[0]?.environmentId ?? null) : null;

  return (
    <>
      <SettingsSection
        title={gt("Read aloud voice")}
        footer={gt(
          "These voices read every agent that has none of its own. To give an agent its own voice, press and hold it on the home screen and choose Voice.",
        )}
      >
        <ListChoiceRow
          label={gt("An environment's voice")}
          description={
            voiced.length > 0
              ? gt(
                  "A natural voice, made on the computer a thread runs on and played here. This phone's voice takes over whenever that computer can't be reached.",
                )
              : gt("Needs an environment running a version of T3 Code that can read aloud.")
          }
          selected={source === "environment"}
          disabled={voiced.length === 0}
          onPress={() =>
            preview(
              savePreferences({ transform: () => ({ readAloudSource: undefined }) }),
              voiced[0]?.environmentId ?? null,
            )
          }
        />
        <ListChoiceRow
          label={gt("This phone's voice")}
          description={gt("Works with no connection.")}
          separated
          selected={source === "phone"}
          onPress={() => preview(savePreferences({ readAloudSource: "phone" }), null)}
        />
      </SettingsSection>
      {source === "environment"
        ? voiced.map((environment) => (
            <EnvironmentVoiceSection
              key={environment.environmentId}
              environmentId={environment.environmentId}
              label={environment.label}
              voiceId={readAloudEnvironmentVoice}
            />
          ))
        : null}
      <SettingsSection title={gt("This phone's voice")}>
        <ListChoiceRow
          label={gt("Automatic", { $context: "voice choice" })}
          description={
            automatic
              ? gt("The best voice on this phone: {name}", { name: automatic.name })
              : gt("The phone's standard voice")
          }
          selected={chosen === null}
          onPress={() =>
            preview(savePreferences({ transform: () => ({ readAloudVoice: undefined }) }), null)
          }
        />
        <PhoneVoiceRows
          voices={voices}
          selectedId={chosen?.id ?? null}
          onChoose={(voice) => preview(savePreferences({ readAloudVoice: voice.id }), null)}
        />
      </SettingsSection>
      <Text className="px-4 text-sm text-foreground-muted">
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
            onPress={() => preview(savePreferences({ readAloudSpeed: speed }), previewEnvironment)}
          />
        ))}
      </SettingsSection>
      <SettingsSection
        title={gt("Voice mode microphone")}
        footer={gt(
          "With no Bluetooth headset connected, the phone's microphone records either way.",
        )}
      >
        <ListChoiceRow
          label={gt("AirPods microphone")}
          description={gt(
            "You listen and speak through your AirPods or other headset. Their presses don't work while you record, so use the buttons on screen or on the lock screen. Sound may drop to call quality while you record.",
          )}
          selected={microphone === "headphones"}
          onPress={() =>
            void savePreferences({ transform: () => ({ voiceModeMicrophone: undefined }) })
          }
        />
        <ListChoiceRow
          label={gt("Phone microphone")}
          description={gt(
            "You listen through your headset and speak to the phone, so the headset's presses work while you record. Keep the phone where it can hear you.",
          )}
          separated
          selected={microphone === "phone"}
          onPress={() => void savePreferences({ voiceModeMicrophone: "phone" })}
        />
      </SettingsSection>
      <SettingsSection title={gt("In voice mode")}>
        <SettingsSwitchRow
          label={gt("Read replies to automatic wake-ups")}
          subtitle={gt(
            "Off, voice mode reads only what the agent says in answer to you. On, it also reads what the agent says after a scheduled task, another agent's message or a finished background job woke it.",
          )}
          value={readAloudWakeUps}
          onValueChange={(value) => void savePreferences({ readAloudWakeUps: value })}
        />
        <SettingsSwitchRow
          label={gt("Action sounds")}
          subtitle={gt(
            "Short sounds as voice mode starts, records, sends or skips, for when the phone is out of sight. The speaker button in voice mode turns them on and off too.",
          )}
          value={!voiceModeCuesMuted}
          onValueChange={(value) => void savePreferences({ voiceModeCuesMuted: !value })}
        />
      </SettingsSection>
      <SettingsSection
        title={gt("Action button")}
        footer={gt(
          "To use it, make a shortcut in the Shortcuts app that runs Voice Reply, and choose it under Action Button in the Settings app. With voice mode on and this app on screen, one press pauses the reading, two start a reply and three skip the message. While you record, one press keeps the recording, two send it and three throw it away. Presses further apart than this count on their own.",
        )}
      >
        <SliderRow
          icon="timer"
          label={gt("Time between presses")}
          valueLabel={gt("{seconds} s", { seconds: actionButtonWindow / 1000 })}
          min={ACTION_BUTTON_WINDOW.min}
          max={ACTION_BUTTON_WINDOW.max}
          step={ACTION_BUTTON_WINDOW.step}
          value={actionButtonWindow}
          onChange={(value) =>
            void savePreferences({
              transform: () => ({
                voiceModeActionButtonWindow:
                  value === ACTION_BUTTON_WINDOW.default ? undefined : value,
              }),
            })
          }
        />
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
