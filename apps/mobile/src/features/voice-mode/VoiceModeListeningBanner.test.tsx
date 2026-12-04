import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { readonly children?: ReactNode };

const controls = vi.hoisted(() => ({
  press: vi.fn(),
  doublePress: vi.fn(),
  triplePress: vi.fn(),
  pause: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Children) => <section>{children}</section> },
  FadeInUp: { duration: () => undefined },
  FadeOut: { duration: () => undefined },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
// Stands for iOS's window-level layer, which shows above modal screens such as Settings.
vi.mock("react-native-screens", () => ({
  FullWindowOverlay: ({ children }: Children) => <aside>{children}</aside>,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <p>{children}</p>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; onPress: () => void }) => (
    <button type="button" onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { threadShellAtom: () => Atom.make({ title: "Albert" }) },
}));
vi.mock("./voiceModeStore", () => ({ voiceModeControls: controls }));

import { appAtomRegistry } from "../../state/atom-registry";
import { VoiceModeListeningBanner } from "./VoiceModeListeningBanner";
import { voiceModeAtom } from "./voiceModeAtom";
import {
  initialVoiceModeState,
  reduceVoiceMode,
  voiceModeGestures,
  voiceModeStatus,
  type VoiceModeEvent,
} from "./voiceModeMachine";

const threadRef = { environmentId: "env-1" as EnvironmentId, threadId: "thread-1" as ThreadId };

function voiceMode(events: ReadonlyArray<VoiceModeEvent>) {
  let state = initialVoiceModeState(true);
  for (const event of events) state = reduceVoiceMode(state, event).state;
  appAtomRegistry.set(voiceModeAtom, {
    threadKey: "env-1:thread-1",
    threadRef,
    view: {
      status: voiceModeStatus(state),
      gestures: voiceModeGestures(state),
      readingId: null,
      waiting: 0,
      recordings: 0,
      lastCommand: null,
      output: null,
      input: null,
      received: [],
      problem: null,
    },
  });
}

function renderBanner() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <RegistryContext value={appAtomRegistry}>
        <VoiceModeListeningBanner />
      </RegistryContext>,
    ),
  );
  return {
    overlay: () => container.querySelector("aside"),
    text: () => container.querySelector("p")?.textContent ?? null,
    button: () => container.querySelector("button"),
    update: (events: ReadonlyArray<VoiceModeEvent>) => act(() => voiceMode(events)),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

afterEach(() => {
  appAtomRegistry.set(voiceModeAtom, null);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("shows over every screen only while voice mode holds the microphone open", () => {
  using banner = renderBanner();
  expect(banner.overlay()).toBeNull();

  banner.update([]);
  expect(banner.overlay()).toBeNull();

  banner.update([{ type: "doublePress" }]);
  expect(banner.text()).toBe("Opening the microphone · Albert");

  banner.update([{ type: "doublePress" }, { type: "recordingStarted" }]);
  expect(banner.overlay()).not.toBeNull();
  expect(banner.text()).toBe("Listening · Albert");

  banner.update([{ type: "doublePress" }, { type: "recordingStarted" }, { type: "press" }]);
  expect(banner.overlay()).toBeNull();
});

it("closes the microphone from the banner: Done keeps the recording, Discard drops one still opening", () => {
  using banner = renderBanner();
  banner.update([{ type: "doublePress" }]);
  expect(banner.button()?.textContent).toBe("Discard");
  act(() => banner.button()?.click());
  expect(controls.triplePress).toHaveBeenCalledTimes(1);

  banner.update([{ type: "doublePress" }, { type: "recordingStarted" }]);
  expect(banner.button()?.textContent).toBe("Done");
  act(() => banner.button()?.click());
  expect(controls.press).toHaveBeenCalledTimes(1);
  expect(controls.triplePress).toHaveBeenCalledTimes(1);
});
