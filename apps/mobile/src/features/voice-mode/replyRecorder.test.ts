import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";
import type { VoiceModeNativeEvents } from "../../native/voiceMode";
import { createReplyRecorder } from "./replyRecorder";
import type { ReplyRecorderEvent } from "./voiceModeSession";

function harness(options: { readonly granted?: boolean; readonly heard?: ReadonlyArray<string> }) {
  const heard = [...(options.heard ?? [])];
  const log: string[] = [];
  const events: ReplyRecorderEvent[] = [];
  const waiting: Array<{ readonly type: string; readonly resolve: () => void }> = [];
  let draft = "Typed.";
  let recordings = 0;
  let recorderStopped: ((event: VoiceModeNativeEvents["onRecording"]) => void) | null = null;
  const transcriber: VoiceTranscriber = {
    prepare: async () => ({
      locale: "en-AU",
      transcribe: async () => heard.shift() ?? "",
    }),
  };
  const recorder = createReplyRecorder({
    native: {
      configureRecording: async (bluetooth) => void log.push(`configure bluetooth=${bluetooth}`),
      prepareRecording: async () => `file:///recording-${++recordings}.m4a`,
      startRecording: async () => void log.push("record"),
      stopRecording: async () => void log.push("stop"),
      releaseRecording: async () => void log.push("release"),
      addListener: (_event, listener) => {
        recorderStopped = listener as typeof recorderStopped;
        return { remove: () => (recorderStopped = null) };
      },
    },
    ownerKey: "environment:thread",
    readText: () => draft,
    getTranscriber: () => transcriber,
    requestPermission: async () => ({ granted: options.granted ?? true, canAskAgain: true }),
    deleteRecording: (uri) => void log.push(`delete ${uri}`),
    allowBluetoothMicrophone: () => true,
  });
  recorder.subscribe((event) => {
    events.push(event);
    if (event.type === "transcribed") draft = event.text;
    const index = waiting.findIndex((entry) => entry.type === event.type);
    if (index >= 0) waiting.splice(index, 1)[0]!.resolve();
  });
  return {
    recorder,
    log,
    types: () => events.map((event) => event.type),
    events,
    draft: () => draft,
    recorderStopped: () =>
      recorderStopped?.({ type: "finished", uri: `file:///recording-${recordings}.m4a` }),
    /** Resolves when the recorder next reports `type`. */
    until: (type: ReplyRecorderEvent["type"]) =>
      new Promise<void>((resolve) => waiting.push({ type, resolve })),
  };
}

describe("createReplyRecorder", () => {
  beforeEach(() => resetVoiceInputGlobalsForTests());

  it("records, then adds what was said after the words already in the reply box", async () => {
    const h = harness({ heard: ["ship it"] });
    const started = h.until("started");
    h.recorder.start();
    await started;
    expect(h.log).toEqual(["configure bluetooth=true", "record"]);

    const transcribed = h.until("transcribed");
    h.recorder.finish();
    await transcribed;
    expect(h.types()).toEqual(["started", "transcribed"]);
    expect(h.draft()).toBe("Typed. ship it");
  });

  it("starts the next recording once the last one has let go of the microphone", async () => {
    const h = harness({ heard: ["one", "two"] });
    let started = h.until("started");
    h.recorder.start();
    await started;
    let transcribed = h.until("transcribed");
    h.recorder.finish();
    await transcribed;

    // Asked for the instant the transcript lands, as a press during transcription does.
    started = h.until("started");
    h.recorder.start();
    await started;
    transcribed = h.until("transcribed");
    h.recorder.finish();
    await transcribed;

    expect(h.types()).toEqual(["started", "transcribed", "started", "transcribed"]);
    expect(h.draft()).toBe("Typed. one two");
  });

  it("reports silence apart from failure, and is ready to record again", async () => {
    const h = harness({ heard: ["  ", "now I speak"] });
    let started = h.until("started");
    h.recorder.start();
    await started;
    const silent = h.until("noSpeech");
    h.recorder.finish();
    await silent;

    started = h.until("started");
    h.recorder.start();
    await started;
    const transcribed = h.until("transcribed");
    h.recorder.finish();
    await transcribed;
    expect(h.types()).toEqual(["started", "noSpeech", "started", "transcribed"]);
  });

  it("says so when the microphone closes by itself, and still keeps the words", async () => {
    const h = harness({ heard: ["cut off at the limit"] });
    const started = h.until("started");
    h.recorder.start();
    await started;
    const transcribed = h.until("transcribed");
    h.recorderStopped();
    await transcribed;
    expect(h.types()).toEqual(["started", "ended", "transcribed"]);
  });

  it("keeps nothing of a recording that is thrown away", async () => {
    const h = harness({ heard: ["never mind"] });
    const started = h.until("started");
    h.recorder.start();
    await started;
    h.recorder.cancel();
    expect(h.types()).toEqual(["started"]);
    expect(h.draft()).toBe("Typed.");
  });

  it("fails with the reason when the microphone is refused", async () => {
    const h = harness({ granted: false });
    const failed = h.until("failed");
    h.recorder.start();
    await failed;
    expect(h.events).toEqual([
      { type: "failed", message: "Microphone access is required for voice input." },
    ]);
  });
});
