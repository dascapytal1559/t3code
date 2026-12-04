import { msg, type Msg } from "gt-react-native";

/** The voices in the order they are offered: by accent, with the storybook characters last. */
const GROUPS: ReadonlyArray<{ readonly locale: string; readonly title: string | Msg }> = [
  { locale: "en-gb", title: msg("British") },
  { locale: "en-us", title: msg("American") },
  { locale: "en-au", title: msg("Australian") },
  { locale: "character", title: msg({ context: "storybook character voices" })`Characters` },
];

/**
 * Voices one group per accent, the default voice leading its group; voices of an accent with no
 * group of its own come last, under a null locale and title.
 */
export function groupVoicesByAccent<Voice extends { readonly id: string; readonly locale: string }>(
  voices: ReadonlyArray<Voice>,
  defaultVoiceId: string,
) {
  const known = new Set(GROUPS.map((group) => group.locale));
  const ordered = [...voices].sort(
    (a, b) => Number(b.id === defaultVoiceId) - Number(a.id === defaultVoiceId),
  );
  return [
    ...GROUPS.map((group) => ({
      locale: group.locale as string | null,
      title: group.title as string | null,
      voices: ordered.filter((voice) => voice.locale === group.locale),
    })),
    { locale: null, title: null, voices: ordered.filter((voice) => !known.has(voice.locale)) },
  ].filter((group) => group.voices.length > 0);
}
