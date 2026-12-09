import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { phoneVoices, speechEngine } from "./activeSpeechEngine";
import { projectVoice } from "@t3tools/client-runtime/read-aloud/voice";
import { agentVoiceKey, withAgentVoice } from "./agentVoice";
import {
  ENVIRONMENT_VOICE_SAMPLE,
  useEnvironmentVoice,
  useSaveAgentVoice,
} from "./environmentVoice";
import { deviceLanguage, offeredVoices, pickDefaultVoice } from "./speechEngine";
import { EnvironmentVoiceGroups, PhoneVoiceRows } from "./VoiceChoices";

/**
 * One agent's own read-aloud voice: which of its environment's voices reads it, saved on that
 * environment so the desktop reads it the same, and which of the phone's own takes over when that
 * environment can't. Either left on its first row follows the project or Settings, Voice.
 * Choosing one plays it.
 */
export function ThreadVoiceRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly threadId: ThreadId }>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environmentId, threadId } = route.params;
  const agent = { environmentId, threadId };
  const key = agentVoiceKey(agent);
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(agent));
  const { environments } = useEnvironments();
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const label = environment?.label ?? gt`This environment`;
  const environmentVoice = useEnvironmentVoice(environmentId, label);
  const { status } = environmentVoice;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const saveAgentVoice = useSaveAgentVoice();
  const saved = useAtomValue(environmentServerConfigsAtom).get(environmentId)?.settings
    .readAloudAgentVoices[threadId];
  const language = deviceLanguage();
  // Read once per visit: the list changes only when a voice is downloaded in iOS Settings.
  const [voices] = useState(() => offeredVoices(phoneVoices(), language));
  if (!speechEngine || !AsyncResult.isSuccess(preferences)) return null;
  const engine = speechEngine;
  const { readAloudSource, readAloudVoice, readAloudEnvironmentVoice, readAloudAgentVoices } =
    preferences.value;
  const ownPhoneVoice = readAloudAgentVoices?.[key]?.phoneVoice;
  // The saved voice reads unless the environment no longer offers it (`agentVoiceId`).
  const ownEnvironmentVoice = status?.voices.some((voice) => voice.id === saved)
    ? saved
    : undefined;
  const voiced = environment?.serverConfig?.environment.capabilities.speechSynthesis === true;
  const usesEnvironment = voiced && readAloudSource !== "phone";

  // Spoken once the change is saved: the engine reads the saved choice for each utterance.
  const chooseEnvironmentVoice = (voiceId: string | undefined) =>
    void saveAgentVoice(agent, voiceId)
      .then((done) =>
        done
          ? engine.speak({
              id: "preview",
              text: ENVIRONMENT_VOICE_SAMPLE,
              environmentId,
              agent,
            })
          : undefined,
      )
      .catch(() => {});
  const choosePhoneVoice = (voiceId: string | undefined) =>
    void savePreferences({
      transform: (current) => ({
        readAloudAgentVoices: withAgentVoice(current.readAloudAgentVoices, key, voiceId),
      }),
    })
      .then(() =>
        engine.speak({
          id: "preview",
          text: gt`This is how your messages will sound.`,
          environmentId: null,
          agent,
        }),
      )
      .catch(() => {});

  const projectDefault = projectVoice(status?.voices, thread?.projectId);
  // A project with a voice of its own reads in it until the agent picks another.
  const defaultEnvironmentVoice =
    status?.voices.find((voice) => voice.id === projectDefault) ??
    status?.voices.find((voice) => voice.id === readAloudEnvironmentVoice) ??
    status?.voices.find((voice) => voice.id === status.defaultVoiceId);
  const settingsPhoneVoice =
    voices.find((voice) => voice.id === readAloudVoice) ?? pickDefaultVoice(voices, language);

  return (
    <SettingsScreen title={gt`Voice for ${{ agent: thread?.title ?? gt`this agent` }}`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-screen-edge pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text className="px-4 text-sm text-foreground-muted">
          {gt`The voice this agent's messages are read in, by the speaker button and in voice mode. Same as Settings follows Settings, Voice.`}
        </Text>
        {usesEnvironment ? (
          status?.state === "ready" ? (
            <>
              <SettingsSection
                title={gt`Voice on ${{ environment: label }}`}
                footer={
                  environmentVoice.canManage
                    ? gt`Saved on ${{ environment: label }}, so its desktop app reads this agent in it too.`
                    : gt`Only a connection that may change ${{ environment: label }}'s settings can choose this voice.`
                }
              >
                <ListChoiceRow
                  label={projectDefault ? gt`Project's voice` : gt`Same as Settings`}
                  description={defaultEnvironmentVoice?.name}
                  selected={ownEnvironmentVoice === undefined}
                  disabled={!environmentVoice.canManage}
                  onPress={() => chooseEnvironmentVoice(undefined)}
                />
              </SettingsSection>
              <EnvironmentVoiceGroups
                voices={status.voices}
                defaultVoiceId={status.defaultVoiceId}
                selectedId={ownEnvironmentVoice ?? null}
                disabled={!environmentVoice.canManage}
                onChoose={(voice) => chooseEnvironmentVoice(voice.id)}
              />
            </>
          ) : (
            <SettingsSection title={gt`Voice on ${{ environment: label }}`}>
              <ListActionRow
                label={gt`No voices to choose from`}
                description={
                  environmentVoice.loading
                    ? gt`Checking…`
                    : gt`${{ environment: label }} is not connected, or its voice model is not downloaded.`
                }
                disabled
                onPress={() => {}}
              />
            </SettingsSection>
          )
        ) : null}
        <SettingsSection
          title={gt`This phone's voice`}
          footer={
            usesEnvironment
              ? gt`Reads this agent whenever ${{ environment: label }} can't.`
              : voiced
                ? gt`Settings, Voice is set to this phone's voice, so this one reads this agent.`
                : gt`${{ environment: label }} has no voice of its own, so this one reads this agent.`
          }
        >
          <ListChoiceRow
            label={gt`Same as Settings`}
            description={settingsPhoneVoice?.name ?? gt`The phone's standard voice`}
            selected={ownPhoneVoice === undefined}
            onPress={() => choosePhoneVoice(undefined)}
          />
          <PhoneVoiceRows
            voices={voices}
            selectedId={ownPhoneVoice ?? null}
            onChoose={(voice) => choosePhoneVoice(voice.id)}
          />
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}
