import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { memo } from "react";
import { Pressable, type ColorValue } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { isNoOpReply } from "@t3tools/client-runtime/read-aloud/voice";
import { readAloudPhaseAtom, readAloudSupported, toggleReadAloud } from "./voiceModeStore";

/** Reads one message aloud; a second tap stops it. */
export const ReadAloudButton = memo(function ReadAloudButton(props: {
  readonly messageId: string;
  /** The message as written, markdown and all. */
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tintColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const gt = useGT();
  const phase = useAtomValue(readAloudPhaseAtom(props.messageId));
  if (!readAloudSupported || props.text.trim().length === 0 || isNoOpReply(props.text)) {
    return null;
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={phase === null ? gt`Read aloud` : gt`Stop reading`}
      hitSlop={8}
      onPress={() => {
        void Haptics.selectionAsync();
        toggleReadAloud({
          id: props.messageId,
          markdown: props.text,
          environmentId: props.environmentId,
          threadId: props.threadId,
        });
      }}
      style={({ pressed }) => ({
        width: props.buttonSize,
        height: props.buttonSize,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.52 : 1,
      })}
    >
      {phase === "preparing" ? (
        <AppActivityIndicator size="small" color={props.tintColor} />
      ) : (
        <SymbolView
          name={phase === "speaking" ? "stop.fill" : { ios: "speaker.wave.2", android: "chat" }}
          size={phase === "speaking" ? props.iconSize - 1 : props.iconSize + 1}
          tintColor={props.tintColor}
          type="monochrome"
        />
      )}
    </Pressable>
  );
});
