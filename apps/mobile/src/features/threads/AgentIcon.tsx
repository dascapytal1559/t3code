import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  projectAutoMonogram,
  projectIconColorClassNames,
  resolveProjectIconGlyph,
} from "../../lib/projectIcon";

const SIZE_CLASS_NAMES = {
  tile: { box: "h-14 w-14 rounded-2xl", letter: "text-3xl" },
  tab: { box: "h-8 w-8 rounded-[10px]", letter: "text-base" },
  nav: { box: "h-6 w-6 rounded-[7px]", letter: "text-sm" },
} as const;

/** Fork: an agent's letter in its project's monogram colour, on its home tile, tab and nav seat. */
export function AgentIcon(props: {
  readonly heading: string;
  readonly project: EnvironmentProject | null;
  readonly size: keyof typeof SIZE_CLASS_NAMES;
}) {
  const glyph = props.project
    ? (resolveProjectIconGlyph(props.project.projectIcon, props.project.title) ??
      projectAutoMonogram(props.project.title))
    : null;
  const colors = projectIconColorClassNames(glyph?.kind === "monogram" ? glyph.color : "gray");
  return (
    <View
      className={cn(
        "items-center justify-center",
        SIZE_CLASS_NAMES[props.size].box,
        colors.background,
      )}
    >
      <Text
        className={cn("font-t3-bold", SIZE_CLASS_NAMES[props.size].letter, colors.text)}
        // A bar has a fixed height, so a tab's or seat's letter stays the size of its square.
        allowFontScaling={props.size === "tile"}
      >
        {Array.from(props.heading.trim())[0]?.toLocaleUpperCase() ?? "?"}
      </Text>
    </View>
  );
}
