import * as NodeUtil from "node:util";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CodexSettings, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ServerConfig from "../../apps/server/src/config.ts";
import { findElevenLabsVoice } from "../../apps/server/src/speech/ElevenLabsSpeech.ts";
import { makeCodexTextGeneration } from "../../apps/server/src/textGeneration/CodexTextGeneration.ts";
import { buildSpokenRewritePrompt } from "../../apps/server/src/textGeneration/SpokenRewrite.ts";
import { cases } from "./cases.ts";
import { gradeSpokenRewrite } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string" },
    baseline: { type: "string" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
    "dry-run": { type: "boolean", default: false },
  },
});
const { out, model } = values;
const dryRun = values["dry-run"];
const samples = Number(values.samples);
const fixtures = cases.filter((fixture) => !values.case || values.case.includes(fixture.id));
if (
  !out ||
  (!model && !dryRun) ||
  fixtures.length === 0 ||
  !Number.isSafeInteger(samples) ||
  samples < 1
) {
  throw new Error(
    "Use --out <directory> --model <Codex model> [--case <id>]... [--samples <count>] [--baseline <results.json>] [--dry-run].",
  );
}

const Results = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      sample: Schema.Number,
      text: Schema.optionalKey(Schema.String),
      error: Schema.optionalKey(Schema.String),
      failures: Schema.Array(Schema.String),
      passed: Schema.Boolean,
    }),
  ),
);
type ResultRow = (typeof Results.Type)[number];
const decodeSettings = Schema.decodeEffect(CodexSettings);
const decodeResults = Schema.decodeEffect(Results);
const encodeRows = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

// The prompt and the voice come from the server's source, as the phone's rewrite request builds them.
const prompts = fixtures.map((fixture) => {
  const voice = findElevenLabsVoice(fixture.voiceId);
  if (fixture.voiceId !== undefined && voice === undefined) {
    throw new Error(`${fixture.id}: voice ${fixture.voiceId} is not in the voice catalog.`);
  }
  return {
    fixture,
    cues: voice?.cues ?? [],
    prompt: buildSpokenRewritePrompt(fixture.markdown, voice),
  };
});

await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(out, { recursive: true });
    if (dryRun) {
      yield* fs.writeFileString(
        path.join(out, "prompts.json"),
        yield* encodeRows(prompts.map(({ fixture, prompt }) => ({ id: fixture.id, prompt }))),
      );
      yield* Effect.log(`Wrote ${prompts.length} prompts; no model was called.`);
      return;
    }
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-spoken-rewrite-eval-" });
    const service = yield* makeCodexTextGeneration(yield* decodeSettings({}));
    const baseline = values.baseline
      ? yield* fs.readFileString(values.baseline).pipe(Effect.flatMap(decodeResults))
      : [];
    const results: Array<ResultRow> = [];
    const review = [];
    const key = [];
    for (const { fixture, cues, prompt } of prompts) {
      for (let sample = 1; sample <= samples; sample++) {
        const previous = baseline.find((row) => row.id === fixture.id && row.sample === sample);
        if (values.baseline && !previous) {
          throw new Error(`Missing baseline for ${fixture.id} sample ${sample}.`);
        }
        const generated = yield* service
          .generateTranscriptionPostProcessing({
            cwd,
            prompt,
            modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: model! },
          })
          .pipe(Effect.result);
        const text = Result.isSuccess(generated)
          ? generated.success.transcription.trim()
          : undefined;
        const error = Result.isFailure(generated) ? generated.failure.message : undefined;
        const failures =
          text === undefined ? ["no reply"] : gradeSpokenRewrite(fixture, text, cues);
        const output = {
          ...(text === undefined ? {} : { text }),
          ...(error === undefined ? {} : { error }),
          failures,
          passed: failures.length === 0,
        };
        results.push({ id: fixture.id, sample, ...output });
        yield* Effect.log(
          `${fixture.id} sample ${sample}: ${output.passed ? "passed checks" : output.failures.join("; ")}`,
        );
        const previousOutput = previous && { text: previous.text, error: previous.error };
        const candidate = { text, error };
        const first = !previous || (yield* Random.nextBoolean);
        review.push({
          id: fixture.id,
          source: fixture.source,
          markdown: fixture.markdown,
          rubric: fixture.rubric,
          sample,
          A: first ? candidate : previousOutput,
          B: first ? previousOutput : candidate,
        });
        key.push({ id: fixture.id, sample, candidate: first ? "A" : "B" });
      }
    }
    const failedCases = prompts
      .map(({ fixture }) => fixture.id)
      .filter((id) => {
        const rows = results.filter((row) => row.id === id);
        return rows.filter((row) => !row.passed).length * 2 >= rows.length;
      });
    yield* Effect.log(
      `${results.filter((row) => row.passed).length}/${results.length} samples passed the checks; ` +
        `cases failing: ${failedCases.length === 0 ? "none" : failedCases.join(", ")}. ` +
        "Grade meaning and delivery in review.json before opening answer-key.json.",
    );
    for (const [name, rows] of [
      ["results", results],
      ["review", review],
      ["answer-key", key],
    ] as const) {
      yield* fs.writeFileString(path.join(out, name + ".json"), yield* encodeRows(rows));
    }
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-spoken-rewrite-eval-state-" }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer),
        ),
      ),
    ),
    Effect.scoped,
  ),
);
