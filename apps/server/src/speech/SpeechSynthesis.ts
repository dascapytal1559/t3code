import type {
  EnvironmentSpeakRequest,
  EnvironmentSpeechSynthesisStatus,
  EnvironmentSpeechVoice,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ElevenLabsSpeech from "./ElevenLabsSpeech.ts";
import * as LocalSpeechSynthesis from "./LocalSpeechSynthesis.ts";
import { loadPhonon, type Phonon } from "./phonon.ts";
import * as SpeechModelStore from "./SpeechModelStore.ts";
import { toSpokenForm } from "./spokenForm.ts";
import catalog from "./voiceCatalog.json" with { type: "json" };

/** The loaded model holds a few hundred megabytes; it is let go once nobody has been read to for this long. */
const UNLOAD_AFTER = "5 minutes";
/** Enough for speech, and a seventh of the size of the same sound as WAV. */
const AAC_BITS_PER_SECOND = "48000";

export class SpeechSynthesisUnavailableError extends Schema.TaggedError<SpeechSynthesisUnavailableError>()(
  "SpeechSynthesisUnavailableError",
  { reason: Schema.Literals(["missing-model", "missing-key", "unknown-voice"]) },
) {
  override get message(): string {
    return this.reason === "missing-model"
      ? "The speech model is not downloaded."
      : this.reason === "missing-key"
        ? "No ElevenLabs key is set for this voice."
        : "The speech model has no such voice.";
  }
}

export class SpeechSynthesisError extends Schema.TaggedError<SpeechSynthesisError>()(
  "SpeechSynthesisError",
  {
    operation: Schema.Literals(["download", "remove", "speak"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Speech synthesis failed to ${this.operation}.`;
  }
}

/**
 * Fork: reads text aloud with a model this server downloads and runs itself, so the words never
 * leave the machine: Phonon's voices, or a voice Settings copies from a recording with a local
 * read-aloud model. For a voice of the ElevenLabs account whose key is set, it uses ElevenLabs.
 * Clients play the sound it returns.
 */
export class SpeechSynthesis extends Context.Service<
  SpeechSynthesis,
  {
    readonly status: Effect.Effect<EnvironmentSpeechSynthesisStatus>;
    /** Fetches the model and the default voice. Callers during a download share it. */
    readonly download: Effect.Effect<EnvironmentSpeechSynthesisStatus, SpeechSynthesisError>;
    readonly remove: Effect.Effect<EnvironmentSpeechSynthesisStatus, SpeechSynthesisError>;
    /**
     * The sound of this prose: an MPEG-4 AAC file where the host can encode one, else WAV, or
     * MP3 from ElevenLabs or a recorded voice, and no bytes at all when nothing in it can be said.
     * A Phonon voice not yet used is fetched first.
     */
    readonly speak: (
      request: EnvironmentSpeakRequest,
    ) => Effect.Effect<Uint8Array, SpeechSynthesisUnavailableError | SpeechSynthesisError>;
  }
>()("t3/speech/SpeechSynthesis") {}

const MODEL = { id: catalog.model.id, revision: catalog.model.revision };
const MODEL_FILES = [
  { ...MODEL, ...catalog.model.files.weights },
  { ...MODEL, ...catalog.model.files.tokenizer },
  { ...MODEL, ...catalog.model.files.config },
] as const;
const MODEL_SIZE = MODEL_FILES.reduce((total, file) => total + file.size, 0);
const VOICES = catalog.voices.list;

const voiceFile = (voice: (typeof VOICES)[number]) => ({
  id: catalog.voices.id,
  revision: catalog.voices.revision,
  filename: `voices/${voice.id}.safetensors`,
  storedAs: `phonon-voice-${voice.id}.safetensors`,
  size: voice.size,
  sha256: voice.sha256,
});

const WIRE_VOICES: EnvironmentSpeechSynthesisStatus["voices"] = VOICES.map((voice) => ({
  id: voice.id,
  name: voice.name,
  locale: voice.locale,
  ...(voice.gender === "female" || voice.gender === "male" ? { gender: voice.gender } : {}),
  description: voice.description,
}));

const recordedWireVoice = (voice: LocalSpeechSynthesis.RecordedVoice): EnvironmentSpeechVoice => ({
  id: voice.id,
  name: voice.name,
  locale: voice.locale,
  description: `Copied from a recording by ${voice.modelName} on this computer.`,
  performs: true,
  madeLocally: true,
  ...(voice.defaultForProjects.length > 0 && { defaultForProjects: voice.defaultForProjects }),
});

/** Mono 16-bit PCM in a WAV file. */
export function encodeWav(pcm: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + pcm.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  for (let index = 0; index < pcm.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[index]!));
    view.setInt16(44 + index * 2, Math.round(sample * 32767), true);
  }
  return bytes;
}

const make = Effect.gen(function* () {
  const store = yield* SpeechModelStore.SpeechModelStore;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const elevenLabs = yield* ElevenLabsSpeech.ElevenLabsSpeech;
  const local = yield* LocalSpeechSynthesis.LocalSpeechSynthesis;
  const scope = yield* Effect.scope;
  const unloadTimer = yield* FiberHandle.make();
  // Two sentences asked for at once in a voice not yet used would otherwise write one file twice.
  const voiceLock = yield* Semaphore.make(1);

  let transfer:
    | {
        downloaded: number;
        verifying: boolean;
        readonly fiber: Deferred.Deferred<Fiber.Fiber<void, SpeechSynthesisError>>;
      }
    | undefined;
  let engine: Phonon | undefined;
  let speaking = 0;

  const unload = Effect.promise(async () => {
    const loaded = engine;
    engine = undefined;
    await loaded?.dispose();
  });
  yield* Effect.addFinalizer(() => unload);

  // Built-in voices are asked first when reading, so a recorded voice with one's id is left out.
  const recordedVoices = local.recordedVoices.pipe(
    Effect.map((recorded) =>
      recorded.filter(
        (voice) =>
          !VOICES.some((entry) => entry.id === voice.id) &&
          !ElevenLabsSpeech.findElevenLabsVoice(voice.id),
      ),
    ),
  );

  // A project a recorded voice reads for is taken from the catalog's voices: Settings decides.
  const voices = Effect.gen(function* () {
    const recorded = yield* recordedVoices;
    const claimed = new Set(recorded.flatMap((voice) => voice.defaultForProjects));
    const cloud = (yield* elevenLabs.voices).map(({ defaultForProjects, ...voice }) => {
      const kept = defaultForProjects?.filter((projectId) => !claimed.has(projectId)) ?? [];
      return kept.length > 0 ? { ...voice, defaultForProjects: kept } : voice;
    });
    return [...recorded.map(recordedWireVoice), ...WIRE_VOICES, ...cloud];
  });

  const status: SpeechSynthesis["Service"]["status"] = Effect.gen(function* () {
    const installed = yield* Effect.forEach(MODEL_FILES, (file) => store.isReady(file));
    return {
      state: transfer
        ? transfer.verifying
          ? "verifying"
          : "downloading"
        : installed.every(Boolean)
          ? "ready"
          : "missing-model",
      model: catalog.model.name,
      size: MODEL_SIZE,
      ...(transfer ? { downloaded: transfer.downloaded } : {}),
      defaultVoiceId: catalog.voices.default,
      voices: yield* voices,
    };
  });

  // `download` returns at once for a voice already here and verified.
  const voicePath = (voice: (typeof VOICES)[number]) =>
    voiceLock.withPermits(1)(store.download(voiceFile(voice)));

  const fetchFiles = Effect.fn("SpeechSynthesis.fetchFiles")(function* (
    current: NonNullable<typeof transfer>,
  ) {
    let fetched = 0;
    for (const file of MODEL_FILES) {
      yield* store.download(file, {
        onProgress: (downloaded) => {
          current.downloaded = fetched + downloaded;
          current.verifying = false;
        },
        onVerificationStart: () => {
          current.verifying = true;
        },
      });
      fetched += file.size;
      current.downloaded = fetched;
    }
    const voice = VOICES.find((entry) => entry.id === catalog.voices.default);
    if (voice) yield* voicePath(voice);
  });

  // Forked into the service's scope: a client that hangs up mid-download does not cancel it.
  // The reservation is published before forking, as a cached transfer can finish first.
  const downloadFiber = Effect.gen(function* () {
    if (transfer) return yield* Deferred.await(transfer.fiber);
    const current = {
      downloaded: 0,
      verifying: false,
      fiber: Deferred.makeUnsafe<Fiber.Fiber<void, SpeechSynthesisError>>(),
    };
    transfer = current;
    const fiber = yield* fetchFiles(current).pipe(
      Effect.mapError((cause) => new SpeechSynthesisError({ operation: "download", cause })),
      Effect.forkIn(scope),
    );
    fiber.addObserver(() => {
      if (transfer === current) transfer = undefined;
    });
    yield* Deferred.succeed(current.fiber, fiber);
    return fiber;
  }).pipe(Effect.uninterruptible);

  // A download that `remove` cancelled is not a failure: the status says what is there now.
  const download: SpeechSynthesis["Service"]["download"] = Effect.gen(function* () {
    const exit = yield* Fiber.await(yield* downloadFiber);
    if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
      return yield* Effect.failCause(exit.cause);
    }
    return yield* status;
  }).pipe(Effect.withSpan("SpeechSynthesis.download"));

  const remove: SpeechSynthesis["Service"]["remove"] = Effect.gen(function* () {
    if (transfer) yield* Deferred.await(transfer.fiber).pipe(Effect.flatMap(Fiber.interrupt));
    yield* unload;
    yield* voiceLock
      .withPermits(1)(
        Effect.forEach([...MODEL_FILES, ...VOICES.map(voiceFile)], (file) => store.remove(file)),
      )
      .pipe(Effect.mapError((cause) => new SpeechSynthesisError({ operation: "remove", cause })));
    return yield* status;
  }).pipe(Effect.withSpan("SpeechSynthesis.remove"));

  // The Mac's own converter. Without it, or on another system, the sound goes out as WAV.
  const compress = Effect.fn("SpeechSynthesis.compress")(function* (wav: Uint8Array) {
    if (platform !== "darwin") return wav;
    return yield* Effect.gen(function* () {
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-speech-" });
      const input = path.join(directory, "speech.wav");
      const output = path.join(directory, "speech.m4a");
      yield* fs.writeFile(input, wav);
      const exitCode = yield* spawner.exitCode(
        ChildProcess.make(
          "/usr/bin/afconvert",
          ["-f", "m4af", "-d", "aac", "-b", AAC_BITS_PER_SECOND, input, output],
          { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
        ),
      );
      return exitCode === 0 ? yield* fs.readFile(output) : wav;
    }).pipe(
      Effect.scoped,
      Effect.orElseSucceed(() => wav),
    );
  });

  // The model is kept while anyone is being read to, then for a while after the last sentence.
  const whileSpeaking = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.suspend(() => {
      speaking += 1;
      return FiberHandle.clear(unloadTimer).pipe(Effect.andThen(effect));
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          speaking -= 1;
          return speaking === 0
            ? FiberHandle.run(unloadTimer, Effect.sleep(UNLOAD_AFTER).pipe(Effect.andThen(unload)))
            : Effect.void;
        }),
      ),
    );

  // One MP3 encoder spans the reading, so its parts join into one file.
  const speakRecorded = Effect.fn("SpeechSynthesis.speakRecorded")(function* (
    voice: LocalSpeechSynthesis.RecordedVoice,
    prose: string,
  ) {
    const text = toSpokenForm(prose);
    if (!/\p{L}/u.test(text)) return new Uint8Array();
    const parts = yield* local
      .stream({ text, model: voice.model, voice: voice.id, speed: 1, language: voice.locale })
      .pipe(
        Stream.filter((part): part is Uint8Array => part instanceof Uint8Array),
        Stream.runCollect,
        Effect.mapError((error) =>
          error.reason === "missing-model"
            ? new SpeechSynthesisUnavailableError({ reason: "missing-model" })
            : new SpeechSynthesisError({ operation: "speak", cause: error }),
        ),
      );
    const bytes = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
    let position = 0;
    for (const part of parts) {
      bytes.set(part, position);
      position += part.byteLength;
    }
    return bytes;
  });

  const speak: SpeechSynthesis["Service"]["speak"] = Effect.fn("SpeechSynthesis.speak")(
    function* (request) {
      const cloud = ElevenLabsSpeech.findElevenLabsVoice(request.voiceId);
      if (cloud) {
        const text = toSpokenForm(request.text, cloud);
        if (!/\p{L}/u.test(text)) return new Uint8Array();
        return yield* elevenLabs
          .speak(cloud, text)
          .pipe(
            Effect.mapError((error) =>
              error._tag === "ElevenLabsSpeechError" && error.reason === "missing-key"
                ? new SpeechSynthesisUnavailableError({ reason: "missing-key" })
                : new SpeechSynthesisError({ operation: "speak", cause: error }),
            ),
          );
      }
      const voice = VOICES.find(
        (entry) => entry.id === (request.voiceId ?? catalog.voices.default),
      );
      if (!voice) {
        const recorded = (yield* recordedVoices).find((entry) => entry.id === request.voiceId);
        if (!recorded)
          return yield* new SpeechSynthesisUnavailableError({ reason: "unknown-voice" });
        return yield* speakRecorded(recorded, request.text);
      }
      const text = toSpokenForm(request.text);
      if (!/\p{L}/u.test(text)) return new Uint8Array();
      const [weights, tokenizer, config] = yield* Effect.forEach(MODEL_FILES, (file) =>
        store.installedPath(file),
      );
      if (!weights || !tokenizer || !config) {
        return yield* new SpeechSynthesisUnavailableError({ reason: "missing-model" });
      }
      const failed = (cause: unknown) => new SpeechSynthesisError({ operation: "speak", cause });
      const voiceWeights = yield* voicePath(voice).pipe(Effect.mapError(failed));
      const speech = yield* Effect.tryPromise({
        try: () => {
          engine ??= loadPhonon({ weights, tokenizer, config });
          return engine.speak(text, voiceWeights);
        },
        catch: failed,
      }).pipe(
        // An engine that failed is not trusted with the next sentence: it is loaded afresh.
        Effect.tapError(() => unload),
        whileSpeaking,
      );
      return yield* compress(encodeWav(speech.pcm, speech.sampleRate));
    },
  );

  return SpeechSynthesis.of({ status, download, remove, speak });
});

export const layer = Layer.effect(SpeechSynthesis, make);
