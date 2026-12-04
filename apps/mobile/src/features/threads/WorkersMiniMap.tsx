import { useAtomValue } from "@effect/atom-react";
import { resolveAppCoordinatorGroup } from "@t3tools/client-runtime/coordinator-group";
import { isListedThreadLineage, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { countThreadListV2CrewStates, resolveThreadListV2CoordinatorCrew } from "./threadListV2";
import { useThreadListNow } from "./use-thread-list-now";
import { WORKERS_MINI_MAP_DOT_CLASS_NAMES, workersMiniMapForm } from "./workers-mini-map";

// A boolean compares by value, so a coordinator's bar re-renders only when it becomes or stops
// being one, never on its workers' streaming.
const coordinatorThreadAtom = Atom.family((threadKey: string) =>
  Atom.make((get) => {
    const listed = get(steadyNavigationThreadShellsAtom).filter(
      (thread) => thread.archivedAt === null && isListedThreadLineage(thread.lineage),
    );
    const thread = listed.find(
      (candidate) => scopedThreadKey(candidate.environmentId, candidate.id) === threadKey,
    );
    return thread !== undefined && resolveAppCoordinatorGroup(listed).coordinators.has(thread);
  }),
);

/** Fork: whether a thread coordinates workers, as FirstMate does. */
export function useIsCoordinatorThread(threadKey: string | undefined) {
  return useAtomValue(coordinatorThreadAtom(threadKey ?? ""));
}

/** Fork: a coordinator's workers and their boxes, kept current with the list's clock. */
export function useCoordinatorCrew(environmentId: EnvironmentId, threadId: string) {
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const now = useThreadListNow(threads);
  return useMemo(
    () => resolveThreadListV2CoordinatorCrew({ threads, environmentId, threadId, now }),
    [threads, environmentId, threadId, now],
  );
}

/**
 * Fork: a coordinator's workers in its thread's bar, a dot each (or a count per colour once they
 * no longer fit). Working dots lead and stand larger; when the dots need two lines, working holds
 * the first. Tapping drops the workers list down.
 */
export function WorkersMiniMap(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const crew = useCoordinatorCrew(props.environmentId, props.threadId);
  const states = crew?.states ?? [];
  const counts = countThreadListV2CrewStates(states);
  const form = workersMiniMapForm(states);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Workers: {working} working, {waiting} waiting, {forYou} for you", {
        working: counts.working,
        waiting: counts.waiting,
        forYou: counts.forYou,
      })}
      accessibilityHint={gt("Shows the workers list")}
      onPress={props.onPress}
      hitSlop={6}
      className="h-9 flex-row items-center justify-center gap-1 px-2.5"
      style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
    >
      {form.kind === "counts" ? (
        form.counts.map(({ state, count }) => (
          <View key={state} className="flex-row items-center gap-[3px] pr-0.5">
            <View
              className={cn(
                "rounded-full",
                state === "working" ? "size-2.5" : "size-[7px]",
                WORKERS_MINI_MAP_DOT_CLASS_NAMES[state],
              )}
            />
            <Text
              allowFontScaling={false}
              className={cn(
                "text-xs tabular-nums",
                state === "working"
                  ? "font-t3-bold text-foreground"
                  : "font-t3-medium text-foreground-muted",
              )}
            >
              {count}
            </Text>
          </View>
        ))
      ) : form.lines.length === 0 ? (
        <SymbolView
          name="person.2"
          size={17}
          type="monochrome"
          tintColorClassName="accent-foreground-muted"
        />
      ) : (
        <View className="items-center gap-1">
          {form.lines.map((line, lineIndex) => (
            // oxlint-disable-next-line react/no-array-index-key -- a line is only its place
            <View key={lineIndex} className="flex-row items-center gap-1">
              {line.map((state, index) => (
                <View
                  // oxlint-disable-next-line react/no-array-index-key -- dots of one colour are interchangeable
                  key={index}
                  className={cn(
                    "rounded-full",
                    state === "working" ? "size-2.5" : "size-[7px]",
                    WORKERS_MINI_MAP_DOT_CLASS_NAMES[state],
                  )}
                />
              ))}
            </View>
          ))}
        </View>
      )}
    </Pressable>
  );
}
