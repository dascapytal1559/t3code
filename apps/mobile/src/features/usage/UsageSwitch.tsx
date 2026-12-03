import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useUsageInk } from "./usageInk";

export interface UsageSwitchOption<T extends string | number> {
  readonly value: T;
  readonly label: string;
  /** Read out in place of a short label such as "30d". */
  readonly accessibilityLabel?: string;
}

/**
 * The desktop's toggle group for a phone: a quiet track with the chosen segment raised on it.
 * The track is 36 pt tall; each segment's touch area fills the 44 pt row around it. Sizes are in
 * points, not spacing steps: a step is 3.5 pt here, and the row must be exactly 44.
 */
export function UsageSwitch<T extends string | number>({
  options,
  selected,
  onSelect,
  accessibilityLabel,
  role = "button",
}: {
  readonly options: readonly UsageSwitchOption<T>[];
  readonly selected: T;
  readonly onSelect: (value: T) => void;
  readonly accessibilityLabel: string;
  /** "tab" where each option shows a different view. */
  readonly role?: "button" | "tab";
}) {
  const ink = useUsageInk();
  return (
    <View
      accessibilityRole={role === "tab" ? "tablist" : undefined}
      accessibilityLabel={accessibilityLabel}
      className="h-[44px] flex-row px-[1px]"
    >
      <View
        pointerEvents="none"
        className="absolute inset-x-0 top-[4px] bottom-[4px] rounded-[10px] border-continuous"
        style={{ backgroundColor: ink.track }}
      />
      {options.map((option) => {
        const active = option.value === selected;
        return (
          <Pressable
            key={option.value}
            accessibilityRole={role}
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(option.value)}
            className="h-[44px] min-w-0 flex-1 justify-center px-[1px] active:opacity-70"
          >
            <View
              className="h-[32px] items-center justify-center rounded-[8px] border-continuous px-[4px]"
              style={
                active
                  ? {
                      backgroundColor: ink.thumb,
                      boxShadow: "0 1px 2px rgba(0, 0, 0, 0.1)",
                    }
                  : undefined
              }
            >
              {/* No `color: undefined`: a style key, even an empty one, replaces the class's colour. */}
              <Text
                numberOfLines={1}
                className="text-sm font-t3-medium text-foreground"
                style={active ? undefined : { color: ink.trackLabel }}
              >
                {option.label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
