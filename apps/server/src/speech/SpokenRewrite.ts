import type { EnvironmentSpokenRewriteRequest } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { buildSpokenRewritePrompt } from "../textGeneration/SpokenRewrite.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { findElevenLabsVoice } from "./ElevenLabsSpeech.ts";
import { SpeechOperationError } from "./SpeechService.ts";

/** Fork: rewords a message for reading aloud, on the model that cleans up dictation. */
export class SpokenRewrite extends Context.Service<
  SpokenRewrite,
  {
    readonly rewrite: (
      input: EnvironmentSpokenRewriteRequest,
    ) => Effect.Effect<{ readonly text: string }, SpeechOperationError>;
  }
>()("t3/speech/SpokenRewrite") {}

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  return SpokenRewrite.of({
    rewrite: Effect.fn("SpokenRewrite.rewrite")(
      function* (input) {
        if (input.markdown.trim().length === 0) return { text: input.markdown };
        const settings = yield* settingsService.getSettings;
        const providers = yield* providerRegistry.getProviders;
        // Providers run in a working directory; a rewrite must not read a checkout.
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-spoken-rewrite-" });
        // Rewording is the cleanup operation with another prompt: one text in, one text out.
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt: buildSpokenRewritePrompt(
            input.markdown,
            findElevenLabsVoice(input.voiceId)?.cues,
          ),
          modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
        });
        const text = generated.transcription.trim();
        return { text: text.length > 0 ? text : input.markdown };
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "spoken-rewrite", cause })),
    ),
  });
});

export const layer = Layer.effect(SpokenRewrite, make);
