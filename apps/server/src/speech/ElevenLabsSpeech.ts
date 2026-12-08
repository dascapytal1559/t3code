import {
  CloudSpeechApiKey,
  isSecretReference,
  type EnvironmentSpeechVoice,
  type ServerSettingsError,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { FetchHttpClient, Headers, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import catalog from "./voiceCatalog.json" with { type: "json" };

export type ElevenLabsVoice = (typeof catalog.elevenlabs.voices)[number];

/** The phone gives a piece ten seconds before its own voice reads on; this leaves it room. */
const SPEAK_TIMEOUT = "9 seconds";
/** ElevenLabs' `system_busy` refusal is retried once after this, inside `SPEAK_TIMEOUT`. */
const BUSY_RETRY_DELAY = "1 second";
const isApiKey = Schema.is(CloudSpeechApiKey);

/** A voice of the ElevenLabs account this server holds a key for, by its ElevenLabs id. */
export function findElevenLabsVoice(voiceId: string | undefined): ElevenLabsVoice | undefined {
  return catalog.elevenlabs.voices.find((voice) => voice.id === voiceId);
}

export class ElevenLabsSpeechError extends Schema.TaggedError<ElevenLabsSpeechError>()(
  "ElevenLabsSpeechError",
  {
    reason: Schema.Literals(["missing-key", "unreadable-key", "refused", "unavailable"]),
    /** ElevenLabs' answer when it refused: out of credits, a rejected key, too many requests. */
    status: Schema.optionalKey(Schema.Number),
  },
) {
  override get message(): string {
    return this.reason === "refused"
      ? `ElevenLabs refused to read aloud (HTTP ${this.status}).`
      : this.reason === "unavailable"
        ? "ElevenLabs could not be reached."
        : "No usable ElevenLabs key is set.";
  }
}

/** Characters sent to ElevenLabs per local day: what sizes the account's plan. */
const Usage = Schema.Record(
  Schema.String,
  Schema.Struct({ characters: Schema.Number, requests: Schema.Number }),
);
const decodeUsage = Schema.decodeUnknownOption(Schema.fromJsonString(Usage));

/** A day as this computer's calendar names it, such as `2026-12-04`. */
const localDay = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const encodeUsage = Schema.encodeEffect(Schema.fromJsonString(Usage));

/**
 * Fork: reads aloud in ElevenLabs voices of the account whose key is set, for the voices
 * `voiceCatalog.json` lists. The text leaves this computer for ElevenLabs, so it is used only for
 * the voices chosen for it.
 */
export class ElevenLabsSpeech extends Context.Service<
  ElevenLabsSpeech,
  {
    /** The catalog's ElevenLabs voices while a key is set, and none without one. */
    readonly voices: Effect.Effect<ReadonlyArray<EnvironmentSpeechVoice>>;
    /** MP3 of `text`, already in spoken form with only the voice's own cues left in it. */
    readonly speak: (
      voice: ElevenLabsVoice,
      text: string,
    ) => Effect.Effect<Uint8Array, ElevenLabsSpeechError | ServerSettingsError>;
  }
>()("t3/speech/ElevenLabsSpeech") {}

export const layer = Layer.effect(
  ElevenLabsSpeech,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const resolver = yield* SecretResolver.SecretResolver;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const http = yield* HttpClient.HttpClient;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const usagePath = path.join(config.stateDir, "speech", "elevenlabs-characters.json");
    const usageLock = yield* Semaphore.make(1);
    const credential = settings.getSettings.pipe(
      Effect.map((value) => value.cloudSpeechCredentials.elevenlabs),
    );

    const voices: ElevenLabsSpeech["Service"]["voices"] = Effect.gen(function* () {
      if (!(yield* credential)) return [];
      const shells = yield* projects.listShells();
      return catalog.elevenlabs.voices.map((voice) => {
        const titles = (voice.defaultForProjects ?? []).map((title) => title.toLowerCase());
        const defaultForProjects = shells
          .filter((shell) => titles.includes(shell.title.trim().toLowerCase()))
          .map((shell) => shell.id);
        return {
          id: voice.id,
          name: voice.name,
          locale: voice.locale,
          gender: voice.gender === "female" ? ("female" as const) : ("male" as const),
          description: voice.description,
          cues: voice.cues,
          ...(voice.cues.length > 0 && { performs: true as const }),
          ...(defaultForProjects.length > 0 ? { defaultForProjects } : {}),
        };
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("ElevenLabs voices could not be listed", error).pipe(Effect.as([])),
      ),
    );

    // An unreadable count is set aside, never overwritten, so a bad write loses no saved day.
    const savedUsage = Effect.gen(function* () {
      const saved = yield* fs.readFileString(usagePath).pipe(
        Effect.map((text) => decodeUsage(text)),
        Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined),
        Effect.orElseSucceed(() => Option.none<typeof Usage.Type>()),
      );
      const usage: Record<string, { characters: number; requests: number }> = {};
      if (saved === undefined) return usage;
      if (Option.isSome(saved)) return Object.assign(usage, saved.value);
      const stamp = DateTime.formatIso(yield* DateTime.now).replaceAll(":", "-");
      const aside = path.join(
        path.dirname(usagePath),
        `elevenlabs-characters.unreadable-${stamp}.json`,
      );
      yield* fs.rename(usagePath, aside);
      yield* Effect.logWarning("ElevenLabs character count was unreadable; set it aside", {
        aside,
      });
      return usage;
    });

    // A count that cannot be written must not silence the voice; it is logged either way.
    const record = Effect.fn("ElevenLabsSpeech.record")(function* (characters: number) {
      const day = localDay.format(yield* Clock.currentTimeMillis);
      const total = yield* usageLock.withPermits(1)(
        Effect.gen(function* () {
          const usage = yield* savedUsage;
          const today = usage[day] ?? { characters: 0, requests: 0 };
          usage[day] = { characters: today.characters + characters, requests: today.requests + 1 };
          yield* writeFileStringAtomically({
            filePath: usagePath,
            contents: `${yield* encodeUsage(usage)}\n`,
          }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          );
          return usage[day].characters;
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("ElevenLabs characters could not be counted", error).pipe(
              Effect.as(undefined),
            ),
          ),
        ),
      );
      yield* Effect.logInfo("ElevenLabs read aloud", { day, characters, charactersToday: total });
    });

    const speak: ElevenLabsSpeech["Service"]["speak"] = Effect.fn("ElevenLabsSpeech.speak")(
      function* (voice, text) {
        const source = yield* credential;
        if (!source) return yield* new ElevenLabsSpeechError({ reason: "missing-key" });
        // A vault that locked since the last piece must not authorize sending another.
        if (isSecretReference(source)) yield* resolver.invalidate([source]);
        const unreadable = () => new ElevenLabsSpeechError({ reason: "unreadable-key" });
        const key = yield* requireSettingsSecret(resolver, source).pipe(
          Effect.mapError(unreadable),
        );
        if (!isApiKey(key)) return yield* unreadable();
        const unavailable = () => new ElevenLabsSpeechError({ reason: "unavailable" });
        // Eleven v4 ignores `voice_settings.speed`; a leading delivery cue is what sets its pace.
        const spoken = voice.pace === undefined ? text : `[${voice.pace}] ${text}`;
        const request = http
          .execute(
            HttpClientRequest.post(
              `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice.id)}/stream`,
            ).pipe(
              HttpClientRequest.setUrlParam("output_format", "mp3_44100_128"),
              HttpClientRequest.setHeader("xi-api-key", key),
              HttpClientRequest.bodyJsonUnsafe({
                text: spoken,
                model_id: catalog.elevenlabs.model,
              }),
            ),
          )
          .pipe(
            Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
            Effect.provideService(HttpClient.TracerPropagationEnabled, false),
            Effect.mapError(unavailable),
          );
        let response = yield* request;
        for (let attempt = 1; ; attempt++) {
          if (response.status >= 200 && response.status < 300) break;
          const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
          const busy = response.status === 429 && detail.includes("system_busy");
          yield* Effect.logWarning("ElevenLabs refused to read aloud", {
            status: response.status,
            detail: detail.slice(0, 300),
            attempt,
          });
          // ElevenLabs turns lower plans away when busy and asks to try again; one retry fits the deadline.
          if (!busy || attempt > 1) {
            return yield* new ElevenLabsSpeechError({ reason: "refused", status: response.status });
          }
          yield* Effect.sleep(BUSY_RETRY_DELAY);
          response = yield* request;
        }
        // ElevenLabs bills once it answers, so neither the deadline nor a gone client skips this.
        yield* Effect.uninterruptible(record(spoken.length));
        return new Uint8Array(yield* response.arrayBuffer.pipe(Effect.mapError(unavailable)));
      },
      (effect) =>
        effect.pipe(
          // Spans record request headers; the key travels in one ElevenLabs names itself.
          Effect.provideService(Headers.CurrentRedactedNames, [
            ...Headers.CurrentRedactedNames.defaultValue(),
            "xi-api-key",
          ]),
          Effect.timeoutOrElse({
            duration: SPEAK_TIMEOUT,
            orElse: () => Effect.fail(new ElevenLabsSpeechError({ reason: "unavailable" })),
          }),
        ),
    );

    return ElevenLabsSpeech.of({ voices, speak });
  }),
);
