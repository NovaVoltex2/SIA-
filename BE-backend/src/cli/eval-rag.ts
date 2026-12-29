import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { envSchema } from '../config/env.schema.js';
import { LLM_ENV_KEYS, resolveLlmSettings } from '../llm/llm.config.js';
import { LlmService } from '../llm/llm.service.js';
import { createChatModel, createEmbeddingModel } from '../llm/model-factory.js';
import { formatReport, loadEvalSet, runRagEval } from '../knowledge/evaluation/rag-eval.js';

/**
 * `pnpm run eval:rag [-- <set.json>...] [--json] [--min-hit-rate=0.8] [--min-citation-accuracy=0.8]`
 *
 * Runs the RAG evaluation sets (default: every `test/fixtures/eval/*.json`) with the models from
 * the environment (LLM_PROVIDER, EMBEDDING_PROVIDER, GEMINI_*, OLLAMA_*, EMBEDDING_DIMENSIONS, RAG_MIN_SCORE): the fake
 * models by default, Gemini or a local model when configured. Exits 1 when a minimum isn't met.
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

  const env = envSchema.pick(LLM_ENV_KEYS).parse(process.env);
  const settings = resolveLlmSettings(env);
  const llm = new LlmService(createChatModel(settings), createEmbeddingModel(settings), settings);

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
