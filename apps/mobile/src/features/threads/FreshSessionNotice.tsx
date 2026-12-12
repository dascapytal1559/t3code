import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { modelPickStartsFresh } from "@t3tools/shared/agentContextPolicy";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Notice } from "../../components/ui/Notice";
import { useProject } from "../../state/entities";
import { selectThreadModel } from "../../state/thread-model-selection";
import { setFreshSessionPending, useComposerDraftSettings } from "../../state/use-composer-drafts";

/**
 * Shown while `/clear` is armed or a model pick waits to start its session; dismissing it keeps
 * the current session.
 */
export function FreshSessionNotice(props: {
  readonly threadKey: string;
  readonly thread: EnvironmentThreadShell;
}) {
  const gt = useGT();
  const { environmentId, projectId, id: threadId, source } = props.thread;
  const project = useProject({ environmentId, projectId });
  const cleared = useComposerDraftSettings(props.threadKey).freshContext === true;
  if (!cleared && !modelPickStartsFresh(source, project ?? undefined)) return null;
  return (
    <View className="px-4 pb-3">
      <Notice
        message={gt`Your next message starts a fresh session. The agent won't see earlier messages in this thread.`}
        icon="arrow.clockwise"
        floating
        onDismiss={() =>
          cleared
            ? setFreshSessionPending(props.threadKey, false)
            : selectThreadModel({ environmentId, threadId }, source.modelSelection)
        }
        dismissLabel={gt`Keep the current session`}
      />
    </View>
  );
}
