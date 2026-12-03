// @effect-diagnostics nodeBuiltinImport:off - the engine runs in a worker thread, behind a Promise boundary outside the Effect runtime.
import * as NodeModule from "node:module";
import * as NodeWorkerThreads from "node:worker_threads";

/**
 * Fork: Phonon, the text-to-speech model, as the `phonon-tts` package's WebAssembly build. It runs
 * in a worker thread because a sentence takes it most of a second of solid computing, which would
 * stall every connected client if it ran beside the server's own work.
 */

// The package's own probe: a module with one Relaxed SIMD instruction, which `WebAssembly.validate`
// rejects where the faster of its two builds cannot run.
const RELAXED_SIMD_PROBE = [
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 61, 1, 59, 0, 253, 12, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 133, 2, 11,
];

// Inline, like the dictation worker, so the packaged server needs no separate worker file. The
// package is loaded from disk by path: its export map offers the module to `import` only.
const entry = `
const { parentPort, workerData } = require("node:worker_threads");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { dirname, join } = require("node:path");
const directory = dirname(workerData.packagePath);
const voices = new Map();
let model;
const loading = (async () => {
  const phonon = createRequire(workerData.packagePath)(join(directory, "wasm", "phonon_tts.js"));
  const relaxed = WebAssembly.validate(new Uint8Array(workerData.probe));
  phonon.initSync({ module: readFileSync(
    join(directory, "wasm", relaxed ? "phonon_tts_bg.wasm" : "phonon_tts_simd_bg.wasm")) });
  model = await phonon.Model.load(readFileSync(workerData.files.weights),
    readFileSync(workerData.files.tokenizer), readFileSync(workerData.files.config),
    "q8", "en", undefined, undefined, "cpu");
})();
const speak = async ({ text, voicePath }) => {
  await loading;
  let voice = voices.get(voicePath);
  if (voice === undefined) {
    voice = model.add_voice(readFileSync(voicePath));
    voices.set(voicePath, voice);
  }
  const frames = [];
  let length = 0;
  try {
    // The package's defaults: the same text and voice always give the same audio.
    model.start_generation(voice, text, 0.3, 4242424242424242n);
    while (model.next_chunk() !== undefined) {
      for (;;) {
        const frame = await model.generation_step();
        if (frame === undefined) break;
        frames.push(frame);
        length += frame.length;
      }
    }
  } finally {
    model.stop_generation();
  }
  const pcm = new Float32Array(length);
  let offset = 0;
  for (const frame of frames) {
    pcm.set(frame, offset);
    offset += frame.length;
  }
  return { pcm, sampleRate: model.sample_rate() };
};
// The model refuses overlapping calls, so requests wait their turn.
let turn = Promise.resolve();
parentPort.on("message", (request) => {
  turn = turn.then(async () => {
    try {
      const speech = await speak(request);
      parentPort.postMessage({ id: request.id, ...speech }, [speech.pcm.buffer]);
    } catch (error) {
      parentPort.postMessage({ id: request.id,
        error: error instanceof Error ? error.stack ?? error.message : String(error) });
    }
  });
});
`;

export interface PhononFiles {
  readonly weights: string;
  readonly tokenizer: string;
  readonly config: string;
}

export interface PhononSpeech {
  /** Mono samples from -1 to 1. */
  readonly pcm: Float32Array;
  readonly sampleRate: number;
}

type Reply =
  | ({ readonly id: number } & PhononSpeech)
  | { readonly id: number; readonly error: string };

/** Starts a Phonon worker on these model files. The first `speak` waits for the model to load. */
export function loadPhonon(files: PhononFiles) {
  const packagePath = NodeModule.findPackageJSON("phonon-tts", import.meta.url);
  if (packagePath === undefined) throw new Error("The speech engine package is unavailable.");
  const worker = new NodeWorkerThreads.Worker(entry, {
    eval: true,
    workerData: { packagePath, files, probe: RELAXED_SIMD_PROBE },
  });
  const pending = new Map<number, ReturnType<typeof Promise.withResolvers<PhononSpeech>>>();
  let stopped: Error | undefined;
  let nextId = 0;
  const fail = (error: Error) => {
    stopped ??= error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  worker.on("message", (reply: Reply) => {
    const request = pending.get(reply.id);
    pending.delete(reply.id);
    if ("error" in reply) request?.reject(new Error(reply.error));
    else request?.resolve({ pcm: reply.pcm, sampleRate: reply.sampleRate });
  });
  worker.on("error", fail);
  worker.on("exit", (code) => fail(new Error(`The speech engine stopped (${code}).`)));
  return {
    speak: (text: string, voicePath: string): Promise<PhononSpeech> => {
      if (stopped) return Promise.reject(stopped);
      const request = Promise.withResolvers<PhononSpeech>();
      const id = nextId++;
      pending.set(id, request);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Node workers do not accept a target origin.
      worker.postMessage({ id, text, voicePath });
      return request.promise;
    },
    dispose: async () => {
      fail(new Error("The speech engine was unloaded."));
      await worker.terminate();
    },
  };
}

export type Phonon = ReturnType<typeof loadPhonon>;
