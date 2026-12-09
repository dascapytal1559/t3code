import { groupVoicesByAccent, type VoiceAccent } from "@t3tools/client-runtime/read-aloud/voice";
import type { EnvironmentSpeechVoice } from "@t3tools/contracts";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { SpeechVoice } from "./speechEngine";

const QUALITY_LABEL: Record<SpeechVoice["quality"], string | Msg> = {
  premium: msg({ context: "voice quality" })`Premium`,
  enhanced: msg({ context: "voice quality" })`Enhanced`,
  default: msg({ context: "voice quality" })`Standard`,
};

const ACCENT_TITLE: Record<VoiceAccent, string | Msg> = {
  "en-gb": msg("British"),
  "en-us": msg("American"),
  "en-au": msg("Australian"),
  character: msg({ context: "storybook character voices" })`Characters`,
};

/** An environment's voices, one section per accent, its default voice leading its group. */
export function EnvironmentVoiceGroups(props: {
  readonly voices: ReadonlyArray<EnvironmentSpeechVoice>;
  readonly defaultVoiceId: string;
  /** The voice ticked; none when the choice lies elsewhere. */
  readonly selectedId: string | null;
  readonly disabled?: boolean;
  readonly onChoose: (voice: EnvironmentSpeechVoice) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const groups = groupVoicesByAccent(props.voices, props.defaultVoiceId).map((group) => ({
    title: group.accent === null ? gt`Other voices` : m(ACCENT_TITLE[group.accent]),
    voices: group.voices,
  }));
  return groups.map((group) => (
    <SettingsSection key={group.title} title={group.title}>
      {group.voices.map((voice, index) => (
        <ListChoiceRow
          key={voice.id}
          label={voice.name}
          description={voice.description}
          separated={index > 0}
          selected={voice.id === props.selectedId}
          disabled={props.disabled}
          onPress={() => props.onChoose(voice)}
        />
      ))}
    </SettingsSection>
  ));
}

/** Rows for the phone's own voices, each under a row the caller puts first. */
export function PhoneVoiceRows(props: {
  readonly voices: ReadonlyArray<SpeechVoice>;
  readonly selectedId: string | null;
  readonly onChoose: (voice: SpeechVoice) => void;
}) {
  const m = useMessages();
  return props.voices.map((voice) => (
    <ListChoiceRow
      key={voice.id}
      label={voice.name}
      description={`${m(QUALITY_LABEL[voice.quality])} · ${voice.language}`}
      separated
      selected={voice.id === props.selectedId}
      onPress={() => props.onChoose(voice)}
    />
  ));
}
