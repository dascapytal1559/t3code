import { it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, type OrchestrationProjectShell } from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ElevenLabsSpeech from "./ElevenLabsSpeech.ts";
import catalog from "./voiceCatalog.json" with { type: "json" };

const WARM_LONDON = catalog.elevenlabs.voices[0]!;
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
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const usage = JSON.parse(
      yield* fs.readFileString(path.join(config.stateDir, "speech", "elevenlabs-characters.json")),
    );
    expect(Object.values(usage)).toEqual([{ characters: 22, requests: 2 }]);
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
    upstream.mockRejectedValueOnce(new TypeError("offline"));
    expect(
      yield* speech
        .speak(WARM_LONDON, "Hello.")
        .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip),
    ).toMatchObject({ _tag: "ElevenLabsSpeechError", reason: "unavailable" });
  }).pipe(Effect.provide(environment)),
);
