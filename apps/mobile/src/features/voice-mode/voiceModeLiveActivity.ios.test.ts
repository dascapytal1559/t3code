import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { VoiceModeActivityProps } from "../../widgets/VoiceModeActivity";

const native = vi.hoisted(() => {
  type Listener = (event: { source: string; target: string }) => void;
  const state = {
    listener: null as Listener | null,
    started: [] as Array<{
      props: VoiceModeActivityProps;
      update: ReturnType<typeof vi.fn>;
      end: ReturnType<typeof vi.fn>;
    }>,
    leftover: { end: vi.fn(async () => {}) },
  };
  const activity = (props: VoiceModeActivityProps, id: string) => {
    const handle = {
      props,
      update: vi.fn(async () => {}),
      end: vi.fn(async () => {}),
    };
    state.started.push(handle);
    return { getId: () => id, update: handle.update, end: handle.end };
  };
  return {
    state,
    factory: {
      start: vi.fn((props: VoiceModeActivityProps) =>
        activity(props, `activity-${state.started.length + 1}`),
      ),
      getInstances: vi.fn(() => [state.leftover]),
      dismissEnded: vi.fn(),
    },
    controls: {
      press: vi.fn(),
      doublePress: vi.fn(),
      triplePress: vi.fn(),
      pause: vi.fn(),
    },
    stopVoiceMode: vi.fn(async () => {}),
  };
});

vi.mock("expo", () => ({ requireOptionalNativeModule: () => ({}) }));
vi.mock("expo-linking", () => ({ createURL: () => "t3code-fork:///" }));
vi.mock("expo-widgets", () => ({
  addUserInteractionListener: (listener: (event: { source: string; target: string }) => void) => {
    native.state.listener = listener;
    return { remove: () => (native.state.listener = null) };
  },
}));
vi.mock("../../widgets/VoiceModeActivity", () => ({ default: native.factory }));
vi.mock("./voiceModeStore", () => ({
  stopVoiceMode: native.stopVoiceMode,
  voiceModeControls: native.controls,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: {
    threadShellAtom: () =>
      Atom.make({ title: "Read the release notes", environmentId: "env-1", projectId: "p-1" }),
  },
}));
vi.mock("../../state/projects", () => ({
  environmentProjects: {
    projectAtom: () => Atom.make({ title: "Albert", agentName: "Albert" }),
  },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { voiceModeAtom } from "./voiceModeAtom";
import { startVoiceModeLiveActivity } from "./voiceModeLiveActivity.ios";
import {
  voiceModeGestures,
  voiceModeStatus,
  initialVoiceModeState,
  reduceVoiceMode,
} from "./voiceModeMachine";
import type { VoiceModeView } from "./voiceModeSession";

const threadRef = { environmentId: "env-1" as EnvironmentId, threadId: "thread-1" as ThreadId };

function on(
  events: ReadonlyArray<{ type: "doublePress" } | { type: "recordingStarted" }>,
  input: VoiceModeView["input"] = null,
): void {
  let state = initialVoiceModeState(true);
  for (const event of events) state = reduceVoiceMode(state, event).state;
  const view: VoiceModeView = {
    status: voiceModeStatus(state),
    gestures: voiceModeGestures(state),
    busy: state.busy,
    readingId: null,
    audible: false,
    waiting: 0,
    recordings: 0,
    lastCommand: null,
    output: null,
    input,
    received: [],
    problem: null,
  };
  appAtomRegistry.set(voiceModeAtom, { threadKey: "env-1:thread-1", threadRef, view });
}

const tap = (source: string, target: string) => native.state.listener?.({ source, target });

describe("voice mode on the lock screen", () => {
  let running: ReturnType<typeof startVoiceModeLiveActivity>;

  beforeEach(() => {
    appAtomRegistry.set(voiceModeAtom, null);
    running = startVoiceModeLiveActivity();
  });

  afterEach(() => {
    running.stop();
    vi.clearAllMocks();
    native.state.started.length = 0;
  });

  it("clears a card left from before launch, when voice mode cannot be on", async () => {
    await running.settled();
    expect(native.factory.dismissEnded).toHaveBeenCalled();
    expect(native.state.leftover.end).toHaveBeenCalledWith("immediate");
    expect(native.factory.start).not.toHaveBeenCalled();
  });

  it("starts with voice mode, follows its state, and ends with it", async () => {
    on([]);
    await running.settled();
    expect(native.factory.start).toHaveBeenCalledTimes(1);
    const [first] = native.state.started;
    expect(first?.props).toMatchObject({
      title: "Albert",
      status: "Waiting for the next message",
      phase: "waiting",
      deepLink: "t3code-fork:///threads/env-1/thread-1",
    });

    on([{ type: "doublePress" }, { type: "recordingStarted" }]);
    await running.settled();
    expect(first?.update).toHaveBeenCalledTimes(1);
    expect(first?.update.mock.calls[0]?.[0]).toMatchObject({ phase: "listening" });

    // The same view again sends nothing to the lock screen.
    on([{ type: "doublePress" }, { type: "recordingStarted" }]);
    await running.settled();
    expect(first?.update).toHaveBeenCalledTimes(1);

    appAtomRegistry.set(voiceModeAtom, null);
    await running.settled();
    expect(first?.end).toHaveBeenCalledWith("immediate");
  });

  it.each([
    {
      microphone: "the headphones' (their presses can't reach it)",
      input: { port: "BluetoothHFP", highQuality: false },
    },
    { microphone: "the phone's", input: { port: "MicrophoneBuiltIn", highQuality: false } },
  ])(
    "drives the gesture behind each button while recording from $microphone, and ignores other activities and passed states",
    async ({ input }) => {
      on([{ type: "doublePress" }, { type: "recordingStarted" }], input);
      await running.settled();

      tap("activity-1", "keep");
      tap("activity-1", "send");
      tap("activity-1", "discard");
      expect(native.controls.press).toHaveBeenCalledTimes(1);
      expect(native.controls.doublePress).toHaveBeenCalledTimes(1);
      expect(native.controls.triplePress).toHaveBeenCalledTimes(1);

      tap("activity-1", "pause");
      tap("some-widget", "keep");
      expect(native.controls.pause).not.toHaveBeenCalled();
      expect(native.controls.press).toHaveBeenCalledTimes(1);

      tap("activity-1", "end");
      expect(native.stopVoiceMode).toHaveBeenCalledTimes(1);
    },
  );

  it("stays off for the rest of the run once iOS refuses it, and comes back next time", async () => {
    on([]);
    await running.settled();
    native.state.started[0]?.update.mockRejectedValueOnce(new Error("gone"));
    on([{ type: "doublePress" }]);
    await running.settled();
    on([{ type: "doublePress" }, { type: "recordingStarted" }]);
    await running.settled();
    expect(native.factory.start).toHaveBeenCalledTimes(1);
    expect(native.state.started[0]?.end).toHaveBeenCalledWith("immediate");

    appAtomRegistry.set(voiceModeAtom, null);
    await running.settled();
    on([]);
    await running.settled();
    expect(native.factory.start).toHaveBeenCalledTimes(2);
  });
});
