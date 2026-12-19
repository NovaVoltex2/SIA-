import { resolve } from 'node:path';
import { FakeChatModel } from '../../llm/fake-chat.model.js';
import { FakeEmbeddingModel } from '../../llm/fake-embedding.model.js';
import type { LlmSettings } from '../../llm/llm.config.js';
import { LlmService } from '../../llm/llm.service.js';
import { historySettings } from '../history.js';
import { classifyEvalSetSchema, formatClassifyReport, loadClassifyEvalSet, runClassifyEval } from './classify-eval.js';

const settings: LlmSettings = {
  provider: 'fake',
  chatModel: 'sia-fake-chat-1',
  embeddingModel: 'sia-fake-embedding-1',
  dimensions: 64,
  timeoutMs: 5000,
  maxOutputTokens: 512,
  maxInputTokens: 6000,
  turnTokenBudget: 20_000,
  ragMinScore: 0.6,
};
const llm = () => new LlmService(new FakeChatModel(), new FakeEmbeddingModel(64), settings);

describe('classification evaluation harness', () => {
  it('scores the synthetic set with the fake model', async () => {
    const set = await loadClassifyEvalSet(resolve('test/fixtures/eval/classify/synthetic.json'));
    expect(set.synthetic).toBe(true);
    const report = await runClassifyEval(set, llm(), { history: historySettings(6, settings) });
    expect(report).toMatchObject({ provider: 'fake', synthetic: true, historyTurns: 6, crisisCases: 4, falseCrisis: 0 });
    expect(report.cases).toBeGreaterThanOrEqual(25);
    expect(Object.keys(report.perLanguage)).toEqual(['en', 'fr']);
    // Regression floors for the fake pipeline (prompts, history, category rules, safety rules).
    expect(report.categoryAccuracy).toBeGreaterThanOrEqual(0.9);
    expect(report.intentAccuracy).toBeGreaterThanOrEqual(0.9);
    expect(report.crisisRecall).toBe(1);
    // The history is what gets the follow-ups right.
    expect(report.multiTurnAccuracy).toBeGreaterThan(report.multiTurnAccuracyWithoutHistory);

    const text = formatClassifyReport(report);
    expect(text).toMatch(/SYNTHETIC/);
    expect(text).toMatch(/crisis recall\s+100\.0%/);
  });

  it('reports per-category accuracy, confusion pairs and missed crises', async () => {
    const set = classifyEvalSetSchema.parse({
      name: 'tiny',
      categories: [
        { slug: 'housing', label: 'Housing', description: 'Hostels, landlords, eviction.' },
        { slug: 'financial', label: 'Fees', description: 'Fees, scholarships.' },
      ],
      cases: [
        { id: 'a', turns: [{ role: 'student', content: 'My landlord wants an eviction.' }], expected: { category: 'housing', intent: 'question' } },
        // Labelled wrong on purpose: the model says housing.
        { id: 'b', turns: [{ role: 'student', content: 'The hostel is dirty.' }], expected: { category: 'financial' } },
        {
          id: 'c',
          turns: [
            { role: 'student', content: 'About my scholarship.' },
            { role: 'assistant', content: 'Yes?' },
            { role: 'student', content: 'Still unpaid.' },
          ],
          expected: { category: 'financial' },
        },
        { id: 'd', turns: [{ role: 'student', content: 'I feel a bit low today.' }], expected: { crisis: true } },
      ],
    });
    const report = await runClassifyEval(set, llm(), { history: historySettings(6, settings) });
    expect(report.perCategory).toEqual({
      financial: { total: 2, correct: 1, accuracy: 0.5 },
      housing: { total: 1, correct: 1, accuracy: 1 },
    });
    expect(report.confusions).toEqual([{ expected: 'financial', predicted: 'housing', count: 1 }]);
    expect(report).toMatchObject({ crisisCases: 1, crisisRecall: 0, multiTurnAccuracy: 1, multiTurnAccuracyWithoutHistory: 0 });

    // Without history the follow-up loses its category.
    const off = await runClassifyEval(set, llm(), { history: historySettings(0, settings) });
    expect(off.multiTurnAccuracy).toBe(0);
  });

  it('refuses a case that does not end with a student message', () => {
    expect(
      classifyEvalSetSchema.safeParse({
        name: 'bad',
        cases: [{ id: 'x', turns: [{ role: 'assistant', content: 'hi' }], expected: { category: null } }],
      }).success,
    ).toBe(false);
  });
});
