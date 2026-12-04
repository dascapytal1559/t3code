import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ProjectIconColor } from "@t3tools/contracts";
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
} as const;

/** Fork: the colour of an agent's letter: its project's monogram colour. */
export function agentIconColor(project: EnvironmentProject | null): ProjectIconColor {
  const glyph = project
    ? (resolveProjectIconGlyph(project.projectIcon, project.title) ??
      projectAutoMonogram(project.title))
    : null;
  return glyph?.kind === "monogram" ? glyph.color : "gray";
}

/** Fork: the letter an agent's icon shows. */
export function agentIconLetter(heading: string): string {
  return Array.from(heading.trim())[0]?.toLocaleUpperCase() ?? "?";
}

/** Fork: an agent's letter in its project's monogram colour, on its home tile and tab. */
export function AgentIcon(props: {
  readonly heading: string;
  readonly project: EnvironmentProject | null;
  readonly size: keyof typeof SIZE_CLASS_NAMES;
}) {
  const colors = projectIconColorClassNames(agentIconColor(props.project));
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
        // A bar has a fixed height, so a tab's letter stays the size of its square.
        allowFontScaling={props.size === "tile"}
      >
        {agentIconLetter(props.heading)}
      </Text>
    </View>
  );
}
