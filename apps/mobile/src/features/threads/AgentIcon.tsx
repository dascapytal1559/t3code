import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  projectAutoMonogram,
  projectIconColorClassNames,
  resolveProjectIconGlyph,
} from "../../lib/projectIcon";

/** Fork: an agent's letter in its project's monogram colour, on its home tile and its tab. */
export function AgentIcon(props: {
  readonly heading: string;
  readonly project: EnvironmentProject | null;
  readonly size: "tile" | "tab";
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
        props.size === "tile" ? "h-14 w-14 rounded-2xl" : "h-8 w-8 rounded-[10px]",
        colors.background,
      )}
    >
      <Text
        className={cn(
          "font-t3-bold",
          props.size === "tile" ? "text-3xl" : "text-base",
          colors.text,
        )}
        // The bar has a fixed height, so the tab's letter stays the size of its square.
        allowFontScaling={props.size === "tile"}
      >
        {Array.from(props.heading.trim())[0]?.toLocaleUpperCase() ?? "?"}
      </Text>
    </View>
  );
}
