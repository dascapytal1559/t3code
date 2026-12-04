import { msg, T, useGT, useMessages, type Msg } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
import type { PhoneHome } from "../../../../lib/phoneHome";
import { saveMobilePreferences } from "../../../../state/preferences";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { usePhoneHome } from "../../../home/use-phone-home";
import { SettingsSection } from "../../components/SettingsSection";

const PHONE_HOME_OPTIONS: ReadonlyArray<{
  readonly value: PhoneHome;
  readonly label: string | Msg;
}> = [
  {
    value: "none",
    label: msg({
      context: "home screen choice: the app opens on the first agent, with a bottom nav",
    })`No home`,
  },
  {
    value: "tiles",
    label: msg({ context: "home screen style: agents as square tiles" })`Tiles`,
  },
  {
    value: "seaChart",
    label: msg({ context: "home screen style: agents drawn on a nautical chart" })`Sea chart`,
  },
  {
    value: "commandDeck",
    label: msg({ context: "home screen style: agents on a control screen" })`Command deck`,
  },
];

/** Fork: what the iPhone opens on: no home, the tiles, or one of the two worlds. */
export function HomeAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const selected = usePhoneHome();

  return (
    <View className="gap-3">
      <SettingsSection title={gt({ context: "settings section: the home screen" })`Home`}>
        {PHONE_HOME_OPTIONS.map((option, index) => (
          <ListChoiceRow
            key={option.value}
            label={m(option.label)}
            selected={selected === option.value}
            separated={index > 0}
            onPress={() => {
              void savePreferences({ phoneHome: option.value });
            }}
          />
        ))}
      </SettingsSection>
      <Text className="px-4 text-sm text-foreground-muted">
        <T>
          No home opens on your first agent, with your first two agents, Usage and More in a bar at
          the bottom; More holds the rest. A home opens on your agents instead, and a thread goes
          back to it. Sea chart and Command deck also show each worker as a small box: working,
          waiting, or holding something for you.
        </T>
      </Text>
    </View>
  );
}
