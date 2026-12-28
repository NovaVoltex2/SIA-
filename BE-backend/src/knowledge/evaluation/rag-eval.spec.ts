import { resolve } from 'node:path';
import { FakeChatModel } from '../../llm/fake-chat.model.js';
import { FakeEmbeddingModel } from '../../llm/fake-embedding.model.js';
import { LlmService } from '../../llm/llm.service.js';
import { loadEvalSet, runRagEval } from './rag-eval.js';

describe('RAG evaluation harness', () => {
  it('scores the synthetic set with the fake models', async () => {
    const llm = new LlmService(new FakeChatModel(), new FakeEmbeddingModel(256), {
      provider: 'fake',
      chatModel: 'sia-fake-chat-1',
      embeddingModel: 'sia-fake-embedding-1',
      dimensions: 256,
      timeoutMs: 5000,
      maxOutputTokens: 512,
      maxInputTokens: 6000,
      turnTokenBudget: 100_000,
      ragMinScore: 0.6,
    });
    const set = await loadEvalSet(resolve('test/fixtures/eval/synthetic.json'));
    const report = await runRagEval(set, llm, { threshold: 0.6 });
    expect(report).toMatchObject({ pairs: 13, answerable: 11, unanswerable: 2 });
    // Regression floor for the fake pipeline (chunking, threshold, prompt, citation parsing).
    expect(report.hitRate).toBeGreaterThanOrEqual(0.85);
    expect(report.citationAccuracy).toBeGreaterThanOrEqual(0.85);
    expect(report.abstentionRate).toBe(1);

    // Follow-ups find their document through the earlier messages, and only through them.
    const followUps = set.pairs.filter((pair) => pair.history.length);
    const results = report.results.slice(8, 11);
    expect(results.map((result) => result.question)).toEqual(followUps.map((pair) => pair.question));
    expect(results.map((result) => result.citationCorrect && result.answerContainsExpected)).toEqual([true, true, true]);
    const alone = { ...set, pairs: followUps.slice(0, 2).map((pair) => ({ ...pair, history: [] })) };
    expect((await runRagEval(alone, llm, { threshold: 0.6 })).citationAccuracy).toBe(0);
  });
});
