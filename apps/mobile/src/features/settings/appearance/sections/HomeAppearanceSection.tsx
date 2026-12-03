import { msg, T, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
import type { HomeStyle } from "../../../../lib/homeStyle";
import { saveMobilePreferences } from "../../../../state/preferences";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useHomeStyle } from "../../../home/use-home-style";
import { SettingsSection } from "../../components/SettingsSection";

const HOME_STYLE_OPTIONS: ReadonlyArray<{
  readonly value: HomeStyle;
  readonly label: string;
}> = [
  {
    value: "tiles",
    label: msg("Tiles", { $context: "home screen style: agents as square tiles" }),
  },
  {
    value: "seaChart",
    label: msg("Sea chart", { $context: "home screen style: agents drawn on a nautical chart" }),
  },
  {
    value: "commandDeck",
    label: msg("Command deck", { $context: "home screen style: agents on a control screen" }),
  },
];

/** Fork: which home the phone shows: today's tiles, or one of the two worlds. */
export function HomeAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const selected = useHomeStyle();

  return (
    <View className="gap-3">
      <SettingsSection title={gt("Home", { $context: "settings section: the home screen" })}>
        {HOME_STYLE_OPTIONS.map((option, index) => (
          <ListChoiceRow
            key={option.value}
            label={m(option.label)}
            selected={selected === option.value}
            separated={index > 0}
            onPress={() => {
              void savePreferences({ homeStyle: option.value });
            }}
          />
        ))}
      </SettingsSection>
      <Text className="px-4 text-sm text-foreground-muted">
        <T>
          How the phone's home draws your agents. Sea chart and Command deck also show each worker
          as a small box: working, waiting, or holding something for you.
        </T>
      </Text>
    </View>
  );
}
