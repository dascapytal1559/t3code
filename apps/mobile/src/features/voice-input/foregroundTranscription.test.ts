import { describe, expect, it, vi } from "vite-plus/test";
import type { PreparedVoiceTranscription } from "@t3tools/client-runtime/voice-input";

vi.mock("react-native", () => ({ AppState: {} }));

import { transcribeInForeground, type AppStateSource } from "./foregroundTranscription";

function fakeAppState(initial: string): Omit<AppStateSource, "currentState"> & {
  currentState: string;
  move(state: string): void;
  readonly listenerCount: number;
} {
  const listeners = new Set<(state: string) => void>();
  return {
    currentState: initial,
    addEventListener: (_type: "change", listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    move(state: string) {
      this.currentState = state;
      for (const listener of listeners) listener(state);
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

function prepareWith(appState: ReturnType<typeof fakeAppState>) {
  let locale = "auto";
  const transcribe = vi.fn(async () => "spoken text");
  const prepared: PreparedVoiceTranscription = {
    get locale() {
      return locale;
    },
    transcribe,
  };
  const transcriber = transcribeInForeground({ prepare: async () => prepared }, appState);
  const signal = new AbortController();
  return {
    transcribe,
    signal,
    setLocale: (next: string) => {
      locale = next;
    },
    prepared: transcriber.prepare({ signal: signal.signal }),
  };
}

describe("transcribeInForeground", () => {
  it("transcribes at once while the app is on screen", async () => {
    const appState = fakeAppState("inactive");
    const { prepared, signal, transcribe } = prepareWith(appState);
    await expect(
      (await prepared).transcribe("file:///voice.m4a", { signal: signal.signal }),
    ).resolves.toBe("spoken text");
    expect(transcribe).toHaveBeenCalledOnce();
  });

  it("waits for the app to return before transcribing a recording that ended in the background", async () => {
    const appState = fakeAppState("background");
    const { prepared, signal, transcribe } = prepareWith(appState);
    const result = (await prepared).transcribe("file:///voice.m4a", { signal: signal.signal });
    await Promise.resolve();
    expect(transcribe).not.toHaveBeenCalled();
    appState.move("background");
    await Promise.resolve();
    expect(transcribe).not.toHaveBeenCalled();
    appState.move("active");
    await expect(result).resolves.toBe("spoken text");
    expect(appState.listenerCount).toBe(0);
  });

  it("stops waiting when the dictation is cancelled in the background", async () => {
    const appState = fakeAppState("background");
    const { prepared, signal, transcribe } = prepareWith(appState);
    const result = (await prepared).transcribe("file:///voice.m4a", { signal: signal.signal });
    signal.abort();
    await expect(result).rejects.toMatchObject({ code: "cancelled" });
    expect(appState.listenerCount).toBe(0);
    appState.move("active");
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("reads the locale the preparation settles on later", async () => {
    const { prepared, setLocale } = prepareWith(fakeAppState("active"));
    const deferred = await prepared;
    setLocale("en-AU");
    expect(deferred.locale).toBe("en-AU");
  });
});
