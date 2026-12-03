import type { EnvironmentSpeechVoice } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { SpeechVoice } from "./speechEngine";

/** The voices in the order they are offered: by accent, with the storybook characters last. */
const GROUPS: ReadonlyArray<{ readonly locale: string; readonly title: string }> = [
  { locale: "en-gb", title: msg("British") },
  { locale: "en-us", title: msg("American") },
  { locale: "character", title: msg("Characters", { $context: "storybook character voices" }) },
];

const QUALITY_LABEL: Record<SpeechVoice["quality"], string> = {
  premium: msg("Premium", { $context: "voice quality" }),
  enhanced: msg("Enhanced", { $context: "voice quality" }),
  default: msg("Standard", { $context: "voice quality" }),
};

/** An environment's voices, one section per accent, its default voice leading its group. */
export function EnvironmentVoiceGroups(props: {
  readonly voices: ReadonlyArray<EnvironmentSpeechVoice>;
  readonly defaultVoiceId: string;
  /** The voice ticked; none when the choice lies elsewhere. */
  readonly selectedId: string | null;
  readonly onChoose: (voice: EnvironmentSpeechVoice) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const known = new Set(GROUPS.map((group) => group.locale));
  const voices = [...props.voices].sort(
    (a, b) => Number(b.id === props.defaultVoiceId) - Number(a.id === props.defaultVoiceId),
  );
  const groups = [
    ...GROUPS.map((group) => ({
      title: m(group.title),
      voices: voices.filter((voice) => voice.locale === group.locale),
    })),
    { title: gt("Other voices"), voices: voices.filter((voice) => !known.has(voice.locale)) },
  ].filter((group) => group.voices.length > 0);
  return groups.map((group) => (
    <SettingsSection key={group.title} title={group.title}>
      {group.voices.map((voice, index) => (
        <ListChoiceRow
          key={voice.id}
          label={voice.name}
          description={voice.description}
          separated={index > 0}
          selected={voice.id === props.selectedId}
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
