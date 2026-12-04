# Spoken rewrite

Checks the prompt that rewords an agent's message so a voice can read it aloud (`buildSpokenRewritePrompt` in [SpokenRewrite.ts](../../apps/server/src/textGeneration/SpokenRewrite.ts)), through the server's real Codex text generation, on synthetic messages. Voiced cases take the cues and direction of a voice from the server's own voice catalog. No audio service is called.

## Run

```sh
cd evals
pnpm spoken-rewrite --dry-run --out runs/spoken-prompts
pnpm spoken-rewrite --model <codex model> --case plain-confirmation --samples 1 --out runs/spoken-smoke
pnpm spoken-rewrite --model <codex model> --out runs/spoken
pnpm spoken-rewrite --model <codex model> --out runs/spoken-new --baseline runs/spoken/results.json
```

- It uses your local Codex login, as the server does when Codex cleans up dictation. The server rewrites on whatever model Settings picks for dictation cleanup; pass that model to test what ships.
- `--dry-run` writes each case's prompt to `prompts.json` and calls no model.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--baseline <results.json>`.
- A run writes `results.json` (each reply and the checks it failed), `review.json` (replies A and B in random order, with each case's rubric) and `answer-key.json`. Grade `review.json` before you open the answer key.
- The program checks what it can: no Markdown, no spelled-out path, link or hash, only the voice's declared cues and each before words, kept facts, forbidden text, and a reply no longer than about one and a half times the message's prose. A case fails when half or more of its samples fail those checks or its rubric. A person grades meaning, order and delivery.
- Cost: the eight cases at three samples are 24 short Codex calls, each a few hundred tokens in and out, charged to your Codex plan's quota; no API key is billed. Dry runs and `run.test.ts` cost nothing.

## Add a case

Add an entry to `cases.ts` with an `id`, a `source` (the commit, issue or thread it came from), the agent's `markdown`, an optional `voiceId` from `apps/server/src/speech/voiceCatalog.json`, the facts to `keep`, text to `forbid`, an optional `maxCues`, and a `rubric`. A case for a fix must fail on the prompt before the fix. Use Acme names and made-up people, never a real message.

The note voice mode adds to a user's message (`LISTENING_NOTE`) shapes the coding agent's reply, not this rewrite. Testing it needs a real agent turn, which [mcp-tool-use](../mcp-tool-use/) replays; this eval does not cover it.
