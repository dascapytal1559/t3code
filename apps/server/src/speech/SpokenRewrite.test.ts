import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId, type ModelSelection } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { buildSpokenRewritePrompt } from "../textGeneration/SpokenRewrite.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as SpokenRewrite from "./SpokenRewrite.ts";
import catalog from "./voiceCatalog.json" with { type: "json" };

const textGenerationSelection = {
  instanceId: ProviderInstanceId.make("fakeapi"),
  model: "fake-model",
};

type Generation = { readonly prompt: string; readonly modelSelection: ModelSelection };

const rewriteWith = (reply: string, markdown: string, voiceId?: string) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make<ReadonlyArray<Generation>>([]);
    const layer = SpokenRewrite.layer.pipe(
      Layer.provide(
        Layer.succeed(TextGeneration.TextGeneration, {
          generateTranscriptionPostProcessing: (input: Generation) =>
            Ref.update(calls, (all) => [...all, input]).pipe(Effect.as({ transcription: reply })),
        } as unknown as TextGeneration.TextGeneration["Service"]),
      ),
      Layer.provide(
        Layer.succeed(ProviderRegistry.ProviderRegistry, {
          getProviders: Effect.succeed([]),
        } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
      ),
      Layer.provide(
        ServerSettings.layerTest({
          textGenerators: {
            [textGenerationSelection.instanceId]: {
              kind: "openaiCompatible",
              baseUrl: "http://127.0.0.1:18999/v1",
              enabled: true,
            },
          },
          textGenerationModelSelection: textGenerationSelection,
        }),
      ),
      Layer.provide(NodeServices.layer),
    );
    const result = yield* Effect.gen(function* () {
      const spokenRewrite = yield* SpokenRewrite.SpokenRewrite;
      return yield* spokenRewrite.rewrite({
        markdown,
        ...(voiceId === undefined ? {} : { voiceId }),
      });
    }).pipe(Effect.provide(layer));
    return { result, calls: yield* Ref.get(calls) };
  });

it.effect("a message is reworded by the text model, with the message inside the prompt", () =>
  Effect.gen(function* () {
    const { result, calls } = yield* rewriteWith(
      " The build passed. ",
      "## Status\n\n- build **passed**",
    );
    assert.strictEqual(result.text, "The build passed.");
    assert.strictEqual(calls.length, 1);
    assert.include(calls[0]!.prompt, "<message>\n## Status\n\n- build **passed**\n</message>");
    assert.deepStrictEqual(
      { instanceId: calls[0]!.modelSelection.instanceId, model: calls[0]!.modelSelection.model },
      textGenerationSelection,
    );
  }),
);

it.effect("an empty reply keeps the message as written, and an empty message asks no model", () =>
  Effect.gen(function* () {
    const kept = yield* rewriteWith("  ", "Done.");
    assert.strictEqual(kept.result.text, "Done.");

    const blank = yield* rewriteWith("ignored", "   ");
    assert.strictEqual(blank.result.text, "   ");
    assert.strictEqual(blank.calls.length, 0);
  }),
);

it.effect("only a voice that performs cues is told it may have them", () =>
  Effect.gen(function* () {
    const plain = yield* rewriteWith("Logged.", "Logged.", "YyKcxPG7iIgS3jsK");
    assert.notInclude(plain.calls[0]!.prompt, "[laughs]");
    assert.notInclude(plain.calls[0]!.prompt, "capitals");

    const performed = yield* rewriteWith("[laughs] Splendid.", "Splendid.", "W9jn8ZGU7y0dumvEsxPL");
    assert.strictEqual(performed.result.text, "[laughs] Splendid.");
    const prompt = performed.calls[0]!.prompt;
    assert.include(prompt, "[softly], [sighs], [laughs]");
    assert.include(prompt, "- [sighs] for mock-weary dry humour.");
    assert.include(prompt, "never at the end of a sentence or line");
    assert.isBelow(prompt.indexOf("[softly], [sighs]"), prompt.indexOf("<message>"));
  }),
);

it.effect("a voice's performance follows the description it was designed from, not a count", () =>
  Effect.gen(function* () {
    const warmLondon = catalog.elevenlabs.voices.find((voice) => voice.name === "Warm London")!;
    assert.strictEqual(
      warmLondon.direction,
      "A warm, gravelly Englishman in his late sixties with a working-class London lilt, unhurried and dry, speaking softly and kindly, close to the microphone.",
    );
    const { calls } = yield* rewriteWith("Splendid.", "Splendid.", warmLondon.id);
    const prompt = calls[0]!.prompt;
    assert.include(prompt, `description of its speaker: "${warmLondon.direction}"`);
    assert.include(prompt, "Read the message as that speaker would say it");
    assert.notMatch(prompt, /at most one|most messages get none/i);
  }),
);

it("a voice without a direction gets none", () => {
  const prompt = buildSpokenRewritePrompt("Splendid.", { cues: ["laughs"] });
  assert.include(prompt, "[laughs]");
  assert.notInclude(prompt, "description of its speaker");
  assert.notInclude(prompt, "[softly]");
});
