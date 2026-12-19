import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { envSchema } from '../config/env.schema.js';
import { FakeChatModel } from '../llm/fake-chat.model.js';
import { FakeEmbeddingModel } from '../llm/fake-embedding.model.js';
import { GeminiChatModel, GeminiEmbeddingModel } from '../llm/gemini.models.js';
import { resolveLlmSettings } from '../llm/llm.config.js';
import { LlmService } from '../llm/llm.service.js';
import { formatReport, loadEvalSet, runRagEval } from '../knowledge/evaluation/rag-eval.js';

/**
 * `pnpm run eval:rag [-- <set.json>...] [--json] [--min-hit-rate=0.8] [--min-citation-accuracy=0.8]`
 *
 * Runs the RAG evaluation sets (default: every `test/fixtures/eval/*.json`) with the models from
 * the environment (LLM_PROVIDER, GEMINI_*, EMBEDDING_DIMENSIONS, RAG_MIN_SCORE): the fake
 * models by default, Gemini when configured. Exits 1 when a minimum isn't met.
 */
async function main() {
  const args = process.argv.slice(2);
  const flags = new Map(
    args.filter((arg) => arg.startsWith('--')).map((arg) => {
      const [name, value] = arg.slice(2).split('=');
      return [name, value ?? 'true'] as const;
    }),
  );
  let files = args.filter((arg) => !arg.startsWith('--')).map((file) => resolve(file));
  if (!files.length) {
    const dir = resolve('test/fixtures/eval');
    files = (await readdir(dir)).filter((name) => name.endsWith('.json')).map((name) => join(dir, name));
  }

  const env = envSchema
    .pick({
      NODE_ENV: true,
      LLM_PROVIDER: true,
      GEMINI_API_KEY: true,
      GEMINI_CHAT_MODEL: true,
      GEMINI_EMBEDDING_MODEL: true,
      EMBEDDING_DIMENSIONS: true,
      LLM_TIMEOUT_MS: true,
      LLM_MAX_OUTPUT_TOKENS: true,
      LLM_MAX_INPUT_TOKENS: true,
      LLM_TURN_TOKEN_BUDGET: true,
      RAG_MIN_SCORE: true,
    })
    .parse(process.env);
  const settings = resolveLlmSettings(env);
  const llm =
    settings.provider === 'gemini'
      ? new LlmService(
          new GeminiChatModel(settings.chatModel, settings.apiKey!),
          new GeminiEmbeddingModel(settings.embeddingModel, settings.dimensions, settings.apiKey!),
          settings,
        )
      : new LlmService(new FakeChatModel(settings.chatModel), new FakeEmbeddingModel(settings.dimensions, settings.embeddingModel), settings);

  let failed = false;
  for (const file of files) {
    const report = await runRagEval(await loadEvalSet(file), llm, { threshold: settings.ragMinScore, baseDir: dirname(file) });
    console.log(flags.has('json') ? JSON.stringify(report, null, 2) : formatReport(report));
    const minimums: [string, number][] = [
      ['min-hit-rate', report.hitRate],
      ['min-citation-accuracy', report.citationAccuracy],
      ['min-abstention', report.abstentionRate],
    ];
    for (const [flag, value] of minimums) {
      const minimum = flags.get(flag);
      if (minimum !== undefined && value < Number(minimum)) {
        console.error(`${report.name}: ${flag.replace('min-', '')} ${value.toFixed(3)} is below ${minimum}`);
        failed = true;
      }
    }
  }
  process.exitCode = failed ? 1 : 0;
}

await main();
