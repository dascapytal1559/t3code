import { it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, type OrchestrationProjectShell } from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, vi } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ElevenLabsSpeech from "./ElevenLabsSpeech.ts";
import catalog from "./voiceCatalog.json" with { type: "json" };

const WARM_LONDON = catalog.elevenlabs.voices.find((voice) => voice.name === "Warm London")!;
const WARM_MELBOURNE = catalog.elevenlabs.voices.find((voice) => voice.name === "Warm Melbourne")!;
const ALBERT = ProjectId.make("project-albert");
const shells = [
  { id: ALBERT, title: "Albert" },
  { id: ProjectId.make("project-firstmate"), title: "FirstMate" },
] as unknown as ReadonlyArray<OrchestrationProjectShell>;

const service = (key: string) =>
  ElevenLabsSpeech.ElevenLabsSpeech.pipe(
    Effect.provide(
      ElevenLabsSpeech.layer.pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(
          ServerSettings.ServerSettingsService.layerTest({
            cloudSpeechCredentials: { elevenlabs: key },
          }),
        ),
        Layer.provide(
          Layer.mock(SecretResolver.SecretResolver)({
            read: () => Effect.succeed([]),
            label: () => Effect.succeed(""),
            invalidate: () => Effect.void,
          }),
        ),
        Layer.provide(
          Layer.mock(ProjectStore.ProjectStoreV2)({ listShells: () => Effect.succeed(shells) }),
        ),
      ),
    ),
  );
const usageFile = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return path.join(config.stateDir, "speech", "elevenlabs-characters.json");
});
const environment = ServerConfig.layerTest("/tmp", { prefix: "elevenlabs-speech-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

it.effect("offers no ElevenLabs voice and sends nothing without a key", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1])));
    const speech = yield* service("");
    expect(yield* speech.voices).toEqual([]);
    expect(
      yield* speech
        .speak(WARM_LONDON, "Hello.")
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip),
    ).toMatchObject({ _tag: "ElevenLabsSpeechError", reason: "missing-key" });
    expect(upstream).not.toHaveBeenCalled();
  }).pipe(Effect.provide(environment)),
);

it.effect("offers its voices with their cues, the default for the project they name", () =>
  Effect.gen(function* () {
    const speech = yield* service("sk_fixture");
    expect(yield* speech.voices).toEqual([
      {
        id: WARM_LONDON.id,
        name: "Warm London",
        locale: "en-gb",
        gender: "male",
        description: WARM_LONDON.description,
        cues: ["softly", "sighs", "laughs"],
        performs: true,
      },
      {
        id: WARM_MELBOURNE.id,
        name: "Warm Melbourne",
        locale: "en-au",
        gender: "male",
        description: WARM_MELBOURNE.description,
        cues: ["softly", "sighs", "laughs"],
        performs: true,
        defaultForProjects: [ALBERT],
      },
    ]);
  }).pipe(Effect.provide(environment)),
);

it.effect("asks ElevenLabs for MP3 and counts the characters sent each day", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([0xff, 0xfb])));
    const speech = yield* service("sk_fixture");
    const speak = (text: string) =>
      speech.speak(WARM_LONDON, text).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect([...(yield* speak("[laughs] Logged."))]).toEqual([0xff, 0xfb]);
    yield* speak("Right.");
    yield* speech
      .speak(WARM_MELBOURNE, "Right.")
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    // Eleven v4 has no speed setting, so a voice's pace is a cue leading every piece.
    expect(JSON.parse(String(upstream.mock.calls[2]![1]?.body)).text).toBe("[briskly] Right.");
    const [url, init] = upstream.mock.calls[0]!;
    expect(String(url)).toBe(
      `https://api.elevenlabs.io/v1/text-to-speech/${WARM_LONDON.id}/stream?output_format=mp3_44100_128`,
    );
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("xi-api-key")).toBe("sk_fixture");
    expect(JSON.parse(String(init?.body))).toEqual({
      text: "[laughs] Logged.",
      model_id: "eleven_v4_turbo",
    });
    const fs = yield* FileSystem.FileSystem;
    const usage = JSON.parse(yield* fs.readFileString(yield* usageFile));
    expect(Object.values(usage)).toEqual([{ characters: 38, requests: 3 }]);
  }).pipe(Effect.provide(environment)),
);

it.effect("fails a refusal, such as running out of credits, without counting it", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(
      async () => new Response('{"detail":{"status":"quota_exceeded"}}', { status: 401 }),
    );
    const speech = yield* service("sk_fixture");
    expect(
      yield* speech
        .speak(WARM_LONDON, "Hello.")
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip),
    ).toMatchObject({ _tag: "ElevenLabsSpeechError", reason: "refused", status: 401 });
    expect(upstream).toHaveBeenCalledTimes(1);
    upstream.mockRejectedValueOnce(new TypeError("offline"));
    expect(
      yield* speech
        .speak(WARM_LONDON, "Hello.")
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip),
    ).toMatchObject({ _tag: "ElevenLabsSpeechError", reason: "unavailable" });
  }).pipe(Effect.provide(environment)),
);

const BUSY = JSON.stringify({
  detail: {
    status: "system_busy",
    message:
      "The system is experiencing heavy traffic, please try again. Higher subscriptions have higher priority.",
  },
});

/** Speaks in a fiber and resolves `refused` as the first refusal is logged, just before the retry waits. */
const speakUntilRefused = (upstream: typeof fetch, text: string) =>
  Effect.gen(function* () {
    let refusalLogged!: () => void;
    const refused = new Promise<void>((resolve) => (refusalLogged = resolve));
    const logger = Logger.make(({ message }) => {
      if ([message].flat().includes("ElevenLabs refused to read aloud")) refusalLogged();
    });
    const speech = yield* service("sk_fixture");
    const speaking = yield* speech
      .speak(WARM_LONDON, text)
      .pipe(
        Effect.provideService(FetchHttpClient.Fetch, upstream),
        Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
        Effect.result,
        Effect.forkChild,
      );
    yield* Effect.promise(() => refused);
    return speaking;
  });

it.effect("asks again once when ElevenLabs is too busy, and counts only the answer", () =>
  Effect.gen(function* () {
    const upstream = vi
      .fn<typeof fetch>(async () => new Response(new Uint8Array([0xff, 0xfb])))
      .mockResolvedValueOnce(new Response(BUSY, { status: 429 }));
    const speaking = yield* speakUntilRefused(upstream, "Busy.");
    expect(upstream).toHaveBeenCalledTimes(1);
    yield* TestClock.adjust("1 second");
    const audio = yield* Effect.fromResult(yield* Fiber.join(speaking));
    expect([...audio]).toEqual([0xff, 0xfb]);
    expect(upstream).toHaveBeenCalledTimes(2);
    const fs = yield* FileSystem.FileSystem;
    const usage = JSON.parse(yield* fs.readFileString(yield* usageFile));
    expect(Object.values(usage)).toEqual([{ characters: 5, requests: 1 }]);
  }).pipe(Effect.provide(environment)),
);

it.effect("gives up after one retry when ElevenLabs stays busy", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(async () => new Response(BUSY, { status: 429 }));
    const speaking = yield* speakUntilRefused(upstream, "Busy.");
    yield* TestClock.adjust("1 second");
    const result = yield* Fiber.join(speaking);
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "ElevenLabsSpeechError", reason: "refused", status: 429 },
    });
    expect(upstream).toHaveBeenCalledTimes(2);
    const fs = yield* FileSystem.FileSystem;
    expect(yield* fs.exists(yield* usageFile)).toBe(false);
  }).pipe(Effect.provide(environment)),
);

it.effect("does not retry any other refusal, a rate limit included", () =>
  Effect.gen(function* () {
    const upstream = vi.fn<typeof fetch>(
      async () =>
        new Response('{"detail":{"status":"too_many_concurrent_requests"}}', { status: 429 }),
    );
    const speech = yield* service("sk_fixture");
    expect(
      yield* speech
        .speak(WARM_LONDON, "Hello.")
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip),
    ).toMatchObject({ reason: "refused", status: 429 });
    expect(upstream).toHaveBeenCalledTimes(1);
  }).pipe(Effect.provide(environment)),
);

it.effect("counts what ElevenLabs answered even when its audio arrives too late to play", () =>
  Effect.gen(function* () {
    let bodyRequested!: () => void;
    const requested = new Promise<void>((resolve) => (bodyRequested = resolve));
    const stalled = new ReadableStream<Uint8Array>(
      {
        pull: () => {
          bodyRequested();
          return new Promise<void>(() => {});
        },
      },
      { highWaterMark: 0 },
    );
    const upstream = vi.fn<typeof fetch>(async () => new Response(stalled));
    const speech = yield* service("sk_fixture");
    const speaking = yield* speech
      .speak(WARM_LONDON, "Billed.")
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip, Effect.forkChild);
    yield* Effect.promise(() => requested);
    yield* TestClock.adjust("9 seconds");
    expect(yield* Fiber.join(speaking)).toMatchObject({ reason: "unavailable" });
    const fs = yield* FileSystem.FileSystem;
    const usage = JSON.parse(yield* fs.readFileString(yield* usageFile));
    expect(Object.values(usage)).toEqual([{ characters: 7, requests: 1 }]);
  }).pipe(Effect.provide(environment)),
);

it.effect("sets an unreadable count aside rather than overwriting it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = yield* usageFile;
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, '{"2026-12-03":{"characters":5');
    const upstream = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([0xff])));
    const speech = yield* service("sk_fixture");
    yield* speech
      .speak(WARM_LONDON, "Fresh.")
      .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
    expect(Object.values(JSON.parse(yield* fs.readFileString(file)))).toEqual([
      { characters: 6, requests: 1 },
    ]);
    const aside = (yield* fs.readDirectory(path.dirname(file))).filter((name) =>
      name.startsWith("elevenlabs-characters.unreadable-"),
    );
    expect(aside).toHaveLength(1);
    expect(yield* fs.readFileString(path.join(path.dirname(file), aside[0]!))).toBe(
      '{"2026-12-03":{"characters":5',
    );
  }).pipe(Effect.provide(environment)),
);
