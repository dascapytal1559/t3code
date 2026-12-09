import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  downloadEnvironmentSpeechSynthesisModel,
  getEnvironmentSpeechSynthesisStatus,
  removeEnvironmentSpeechSynthesisModel,
} from "@t3tools/client-runtime/voice-input";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { environmentSession, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { runSpeech, speechAtom } from "../voice-input/voiceDestination";

/** What a preview says in an environment's voice. Those voices speak English, so it stays English. */
export const ENVIRONMENT_VOICE_SAMPLE = "This is how your messages will sound.";

/** The connection to an environment that can read aloud itself, or null when it cannot be asked. */
export const environmentVoiceConnectionAtom = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const environment = get(environmentPresentations.presentationAtom(id));
    if (
      environment?.connection.phase !== "connected" ||
      environment.serverConfig?.environment.capabilities.speechSynthesis !== true
    ) {
      return null;
    }
    return Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
  }),
);

/** An environment's voice model and voices; null while it cannot be asked. */
export const environmentVoiceStatusAtom = Atom.family((id: EnvironmentId) =>
  // Kept: every piece read aloud looks up its agent's voice here.
  speechAtom(id, getEnvironmentSpeechSynthesisStatus, environmentVoiceConnectionAtom).pipe(
    Atom.keepAlive,
  ),
);

/** One environment's own voice: whether its model is there, its voices, and fetching or removing the model. */
export function useEnvironmentVoice(environmentId: EnvironmentId, label: string) {
  const gt = useGT();
  const connection = useAtomValue(environmentVoiceConnectionAtom(environmentId));
  const statusAtom = environmentVoiceStatusAtom(environmentId);
  const statusResult = useAtomValue(statusAtom);
  const status = AsyncResult.getOrElse(statusResult, () => null);
  const refresh = useAtomRefresh(statusAtom);
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [busy, setBusy] = useState<"download" | "remove" | null>(null);
  const transferring =
    busy === "download" || status?.state === "downloading" || status?.state === "verifying";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the environment's download progress while one runs
  useEffect(() => {
    if (!transferring) return;
    const timer = setInterval(refresh, 1_000);
    return () => clearInterval(timer);
  }, [transferring, refresh]);

  const run = async (
    action: "download" | "remove",
    title: string,
    work: () => Promise<unknown>,
  ) => {
    setBusy(action);
    try {
      await work();
    } catch (error) {
      Dialog.alert(
        title,
        error instanceof Error ? (errorDisplayMessage(error, m) ?? error.message) : String(error),
      );
    }
    setBusy(null);
    refresh();
  };

  return {
    connection,
    status,
    loading: statusResult._tag === "Initial",
    canManage,
    busy,
    transferring,
    download: () => {
      if (!connection || !status) return;
      Dialog.confirm({
        title: gt`Download ${{ model: status.model }}?`,
        message: gt`${{ environment: label }} will download ${{ size: formatBytes(status.size) }} and use it to read messages aloud.`,
        confirmText: gt({ context: "verb" })`Download`,
        onConfirm: () =>
          void run("download", gt`Could not download the model`, () =>
            runSpeech(downloadEnvironmentSpeechSynthesisModel(connection)),
          ),
      });
    },
    remove: () => {
      if (!connection || !status) return;
      Dialog.confirm({
        title: gt`Remove ${{ model: status.model }}?`,
        message: gt`${{ environment: label }} will delete the model and its voices. This phone's own voice reads aloud until it is downloaded again.`,
        confirmText: gt({ context: "verb" })`Remove`,
        destructive: true,
        onConfirm: () =>
          void run("remove", gt`Could not remove the model`, () =>
            runSpeech(removeEnvironmentSpeechSynthesisModel(connection)),
          ),
      });
    },
  };
}

export type EnvironmentVoice = ReturnType<typeof useEnvironmentVoice>;

/** The environment voice saved for an agent in its environment's settings, by any client. */
export function savedAgentVoice(agent: ScopedThreadRef): string | undefined {
  return appAtomRegistry.get(environmentServerConfigsAtom).get(agent.environmentId)?.settings
    .readAloudAgentVoices[agent.threadId];
}

/**
 * Saves the environment voice an agent reads in, for every client of its environment; undefined
 * returns it to its project's voice or Settings. Resolves true once this phone's copy of the
 * settings shows the change, so what reads next reads in it.
 */
export function useSaveAgentVoice() {
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "agent voice update",
    reportFailure: true,
  });
  const abandon = useRef(() => {});
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops a pending save's settings listener on unmount
  useEffect(() => () => abandon.current(), []);
  return async (agent: ScopedThreadRef, voiceId: string | undefined): Promise<boolean> => {
    abandon.current();
    let stop = () => {};
    const shown = new Promise<boolean>((resolve) => {
      const end = (done: boolean) => {
        stop();
        resolve(done);
      };
      const check = () => {
        if (savedAgentVoice(agent) === voiceId) end(true);
      };
      abandon.current = () => end(false);
      stop = appAtomRegistry.subscribe(environmentServerConfigsAtom, check);
      check();
    });
    const result = await updateSettings({
      environmentId: agent.environmentId,
      input: { patch: { readAloudAgentVoices: { [agent.threadId]: voiceId ?? null } } },
    });
    if (result._tag === "Failure") {
      stop();
      return false;
    }
    return shown;
  };
}
