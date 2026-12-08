import { beforeEach, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, type SpeechSynthesisRequest } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ElevenLabsSpeech from "./ElevenLabsSpeech.ts";
import * as LocalSpeechSynthesis from "./LocalSpeechSynthesis.ts";
import * as SpeechModelStore from "./SpeechModelStore.ts";
import * as SpeechSynthesis from "./SpeechSynthesis.ts";
import catalog from "./voiceCatalog.json" with { type: "json" };

const HUGH = "phonon-voice-YyKcxPG7iIgS3jsK.safetensors";
const MODEL_FILES = Object.values(catalog.model.files).map((file) => file.storedAs);

const engine = vi.hoisted(() => ({
  speak: vi.fn(async (_text: string, _voicePath: string) => ({
    pcm: new Float32Array([0, 0.5, -0.5, 1]),
    sampleRate: 24_000,
  })),
  dispose: vi.fn(async () => {}),
}));
const loadPhonon = vi.hoisted(() => vi.fn((_files: unknown) => engine));
vi.mock("./phonon.ts", () => ({ loadPhonon }));

const installed = new Set<string>();
const fetched: SpeechModelStore.SpeechModelStore["Service"]["download"] = (file) =>
  Effect.sync(() => {
    installed.add(file.storedAs!);
    return file.storedAs!;
  });
const download = vi.fn(fetched);
const store = Layer.succeed(
  SpeechModelStore.SpeechModelStore,
  SpeechModelStore.SpeechModelStore.of({
    isReady: (file) => Effect.sync(() => installed.has(file.storedAs!)),
    installedPath: (file) =>
      Effect.sync(() => (installed.has(file.storedAs!) ? file.storedAs : undefined)),
    download,
    link: () => Effect.succeed([]),
    linkedFrom: () => Effect.undefined,
    remove: (file) =>
      Effect.sync(() => {
        installed.delete(file.storedAs!);
      }),
  }),
);
const WARM_LONDON = catalog.elevenlabs.voices[0]!;
const PROJECT = ProjectId.make("project-1");
const MP3 = new Uint8Array([0xff, 0xfb, 0x90]);
const elevenLabsSpeak = vi.fn(
  (
    _voice: ElevenLabsSpeech.ElevenLabsVoice,
    _text: string,
  ): ReturnType<ElevenLabsSpeech.ElevenLabsSpeech["Service"]["speak"]> => Effect.succeed(MP3),
);
const elevenLabs = Layer.succeed(
  ElevenLabsSpeech.ElevenLabsSpeech,
  ElevenLabsSpeech.ElevenLabsSpeech.of({
    voices: Effect.succeed([
      {
        id: WARM_LONDON.id,
        name: WARM_LONDON.name,
        locale: "en-gb",
        description: "",
        cues: [],
        defaultForProjects: [PROJECT],
      },
    ]),
    speak: (voice, text) => elevenLabsSpeak(voice, text),
  }),
);
const recorded: Array<LocalSpeechSynthesis.RecordedVoice> = [];
const localStream = vi.fn((_request: SpeechSynthesisRequest) =>
  Stream.make(
    new Uint8Array([1, 2]),
    { pcm: new Int16Array(2), rate: 24_000, startSeconds: 0, span: { start: 0, end: 4 } },
    new Uint8Array([3]),
  ),
);
const local = Layer.mock(LocalSpeechSynthesis.LocalSpeechSynthesis)({
  recordedVoices: Effect.sync(() => [...recorded]),
  stream: (request) => localStream(request),
});
// Off the Mac the sound is not compressed, so the bytes here are the WAV the service made.
const layer = SpeechSynthesis.layer.pipe(
  Layer.provide(store),
  Layer.provide(elevenLabs),
  Layer.provide(local),
  Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
  Layer.provide(NodeServices.layer),
);

beforeEach(() => {
  vi.clearAllMocks();
  // Also drops a one-shot stand-in a test queued and never reached.
  download.mockReset().mockImplementation(fetched);
  installed.clear();
  for (const file of MODEL_FILES) installed.add(file);
  installed.add(HUGH);
  recorded.length = 0;
});

it("writes mono 16-bit PCM under a WAV header", () => {
  const wav = SpeechSynthesis.encodeWav(new Float32Array([0, 1, -1, 2]), 24_000);
  const view = new DataView(wav.buffer);
  expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(wav.subarray(8, 16))).toBe("WAVEfmt ");
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(24_000);
  expect(view.getUint32(40, true)).toBe(8);
  expect([0, 1, 2, 3].map((index) => view.getInt16(44 + index * 2, true))).toEqual([
    0, 32767, -32767, 32767,
  ]);
});

it.effect("reports the model as missing until every one of its files is here", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    expect(yield* synthesis.status).toMatchObject({
      state: "ready",
      model: "Phonon 31m",
      defaultVoiceId: "YyKcxPG7iIgS3jsK",
    });
    const { voices } = yield* synthesis.status;
    expect(voices).toHaveLength(catalog.voices.list.length + 1);
    expect(voices.at(-1)?.name).toBe("Warm London");
    expect(voices.find((voice) => voice.id === "YyKcxPG7iIgS3jsK")).toMatchObject({
      name: "Hugh",
      locale: "en-gb",
    });
    installed.delete(MODEL_FILES[1]!);
    expect((yield* synthesis.status).state).toBe("missing-model");
  }).pipe(Effect.provide(layer)),
);

it.effect("fetches the model and the default voice once for everyone who asks", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    installed.clear();
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    download.mockImplementationOnce((file, progress) =>
      Effect.gen(function* () {
        progress?.onProgress?.(1000);
        yield* Deferred.succeed(started, undefined);
        yield* Deferred.await(release);
        installed.add(file.storedAs!);
        return file.storedAs!;
      }),
    );
    const first = yield* Effect.forkChild(synthesis.download);
    const second = yield* Effect.forkChild(synthesis.download);
    yield* Deferred.await(started);
    expect(yield* synthesis.status).toMatchObject({ state: "downloading", downloaded: 1000 });
    yield* Deferred.succeed(release, undefined);
    expect((yield* Fiber.join(first)).state).toBe("ready");
    expect((yield* Fiber.join(second)).state).toBe("ready");
    expect(download.mock.calls.map(([file]) => file.storedAs)).toEqual([...MODEL_FILES, HUGH]);
  }).pipe(Effect.provide(layer)),
);

it.effect("says the tidied text in the default voice and returns the sound", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    const sound = yield* synthesis.speak({ text: "All 148 tests pass, see `apps/web/a.ts`." });
    expect(loadPhonon).toHaveBeenCalledWith({
      weights: "phonon-31m-en.q8.gguf",
      tokenizer: "phonon-31m-en.tokenizer.json",
      config: "phonon-31m-en.config.json",
    });
    expect(engine.speak).toHaveBeenCalledWith(
      "All one hundred and forty-eight tests pass, see a dot ts.",
      HUGH,
    );
    expect(new TextDecoder().decode(sound.subarray(0, 4))).toBe("RIFF");
    expect(sound).toHaveLength(44 + 4 * 2);
    yield* synthesis.speak({ text: "And again." });
    expect(loadPhonon).toHaveBeenCalledTimes(1);
  }).pipe(Effect.provide(layer)),
);

it.effect("returns no sound, and loads nothing, for text with nothing to say", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    expect(yield* synthesis.speak({ text: "✅ --- ***" })).toHaveLength(0);
    expect(loadPhonon).not.toHaveBeenCalled();
  }).pipe(Effect.provide(layer)),
);

it.effect("fetches a voice the first time it is asked for", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    const other = catalog.voices.list.find((voice) => voice.id !== catalog.voices.default)!;
    yield* synthesis.speak({ text: "Hello there.", voiceId: other.id });
    expect(download).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "gradium/phonon-voices",
        filename: `voices/${other.id}.safetensors`,
        sha256: other.sha256,
      }),
    );
    expect(engine.speak).toHaveBeenCalledWith(
      "Hello there.",
      `phonon-voice-${other.id}.safetensors`,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses an unknown voice and a model that is not downloaded", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    expect(
      yield* synthesis.speak({ text: "Hello.", voiceId: "nobody" }).pipe(Effect.flip),
    ).toMatchObject({ _tag: "SpeechSynthesisUnavailableError", reason: "unknown-voice" });
    installed.delete(MODEL_FILES[0]!);
    expect(yield* synthesis.speak({ text: "Hello." }).pipe(Effect.flip)).toMatchObject({
      _tag: "SpeechSynthesisUnavailableError",
      reason: "missing-model",
    });
    expect(loadPhonon).not.toHaveBeenCalled();
  }).pipe(Effect.provide(layer)),
);

it.effect("starts a fresh engine after one fails", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    engine.speak.mockRejectedValueOnce(new Error("the engine fell over"));
    expect(yield* synthesis.speak({ text: "Hello." }).pipe(Effect.flip)).toMatchObject({
      _tag: "SpeechSynthesisError",
      operation: "speak",
    });
    expect(engine.dispose).toHaveBeenCalledTimes(1);
    yield* synthesis.speak({ text: "Hello." });
    expect(loadPhonon).toHaveBeenCalledTimes(2);
  }).pipe(Effect.provide(layer)),
);

it.effect("lets the model go five minutes after the last sentence", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    yield* synthesis.speak({ text: "Hello." });
    yield* TestClock.adjust("4 minutes");
    yield* synthesis.speak({ text: "Still here." });
    yield* TestClock.adjust("4 minutes");
    expect(engine.dispose).not.toHaveBeenCalled();
    yield* TestClock.adjust("1 minute");
    expect(engine.dispose).toHaveBeenCalledTimes(1);
    yield* synthesis.speak({ text: "Back again." });
    expect(loadPhonon).toHaveBeenCalledTimes(2);
  }).pipe(Effect.provide(layer)),
);

it.effect("removing stops a download under way, unloads the model and deletes every file", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    yield* synthesis.speak({ text: "Hello." });
    installed.delete(MODEL_FILES[0]!);
    const started = yield* Deferred.make<void>();
    download.mockImplementationOnce(() =>
      Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
    );
    const downloading = yield* Effect.forkChild(synthesis.download);
    yield* Deferred.await(started);
    expect((yield* synthesis.status).state).toBe("downloading");
    expect((yield* synthesis.remove).state).toBe("missing-model");
    expect((yield* Fiber.join(downloading)).state).toBe("missing-model");
    expect(engine.dispose).toHaveBeenCalledTimes(1);
    expect(installed.size).toBe(0);
  }).pipe(Effect.provide(layer)),
);

it.live.skipIf(HostProcess.Platform.defaultValue() !== "darwin")("sends AAC from a Mac", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    engine.speak.mockResolvedValueOnce({ pcm: new Float32Array(24_000), sampleRate: 24_000 });
    const sound = yield* synthesis.speak({ text: "Hello." });
    expect(new TextDecoder().decode(sound.subarray(4, 8))).toBe("ftyp");
    expect(sound.length).toBeLessThan(44 + 24_000 * 2);
  }).pipe(
    Effect.provide(
      SpeechSynthesis.layer.pipe(
        Layer.provide(store),
        Layer.provide(elevenLabs),
        Layer.provide(local),
        Layer.provide(NodeServices.layer),
      ),
    ),
  ),
);

it.effect("reads a Phonon voice with every cue removed, never spoken", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    yield* synthesis.speak({ text: "[softly] Now, listen. Logged... [laughs] and splendid." });
    expect(engine.speak).toHaveBeenCalledWith(
      "Now, listen. Logged... and splendid.",
      expect.any(String),
    );
    expect(elevenLabsSpeak).not.toHaveBeenCalled();
  }).pipe(Effect.provide(layer)),
);

it.effect("sends an ElevenLabs voice to ElevenLabs with only the cues it performs", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    const sound = yield* synthesis.speak({
      text: "[softly] Now, listen. Plank 1:24 at 7:09 pm, logged. [slow] Done [laughs] and dusted [laughs].",
      voiceId: WARM_LONDON.id,
    });
    expect(sound).toBe(MP3);
    expect(elevenLabsSpeak).toHaveBeenCalledWith(
      WARM_LONDON,
      "[softly] Now, listen. Plank, one minute twenty-four at seven oh nine in the evening, logged. Done [laughs] and dusted.",
    );
    expect(loadPhonon).not.toHaveBeenCalled();
  }).pipe(Effect.provide(layer)),
);

it.effect("sends nothing to ElevenLabs for a piece that is only a cue", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    expect(yield* synthesis.speak({ text: "[laughs]", voiceId: WARM_LONDON.id })).toHaveLength(0);
    expect(elevenLabsSpeak).not.toHaveBeenCalled();
  }).pipe(Effect.provide(layer)),
);

it.effect("fails an ElevenLabs refusal, so the phone's own voice reads on", () =>
  Effect.gen(function* () {
    const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
    elevenLabsSpeak.mockReturnValueOnce(
      Effect.fail(new ElevenLabsSpeech.ElevenLabsSpeechError({ reason: "refused", status: 401 })),
    );
    expect(
      yield* synthesis.speak({ text: "Hello.", voiceId: WARM_LONDON.id }).pipe(Effect.flip),
    ).toMatchObject({ _tag: "SpeechSynthesisError", operation: "speak" });
    elevenLabsSpeak.mockReturnValueOnce(
      Effect.fail(new ElevenLabsSpeech.ElevenLabsSpeechError({ reason: "missing-key" })),
    );
    expect(
      yield* synthesis.speak({ text: "Hello.", voiceId: WARM_LONDON.id }).pipe(Effect.flip),
    ).toMatchObject({ _tag: "SpeechSynthesisUnavailableError", reason: "missing-key" });
    expect(loadPhonon).not.toHaveBeenCalled();
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "reads a recorded voice on the local model, and it takes its project from a catalog voice",
  () =>
    Effect.gen(function* () {
      const synthesis = yield* SpeechSynthesis.SpeechSynthesis;
      recorded.push({
        id: "presenter",
        name: "Field Presenter",
        clip: "speech/voices/presenter.wav",
        transcript: "We walked the creek bed at dawn.",
        model: "qwen3-tts-1.7b-base",
        locale: "en",
        defaultForProjects: [PROJECT],
        modelName: "Qwen3-TTS 1.7B Base",
      });
      const { voices } = yield* synthesis.status;
      expect(voices[0]).toMatchObject({
        id: "presenter",
        performs: true,
        madeLocally: true,
        defaultForProjects: [PROJECT],
      });
      expect(voices.find((voice) => voice.id === WARM_LONDON.id)).not.toHaveProperty(
        "defaultForProjects",
      );
      const sound = yield* synthesis.speak({
        text: "All 148 tests pass, see `apps/web/a.ts`.",
        voiceId: "presenter",
      });
      expect(localStream).toHaveBeenCalledWith({
        text: "All one hundred and forty-eight tests pass, see a dot ts.",
        model: "qwen3-tts-1.7b-base",
        voice: "presenter",
        speed: 1,
        language: "en",
      });
      expect(sound).toEqual(new Uint8Array([1, 2, 3]));
      expect(loadPhonon).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer)),
);
