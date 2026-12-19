import { FakeChatModel } from '../llm/fake-chat.model.js';
import { FakeEmbeddingModel } from '../llm/fake-embedding.model.js';
import type { LlmSettings } from '../llm/llm.config.js';
import { LlmService } from '../llm/llm.service.js';
import type { ProviderChatRequest } from '../llm/llm.types.js';
import { redactPii } from '../llm/redaction.js';
import { CATEGORY_LINE } from '../llm/tasks.js';
import type { Category } from '../network/network.types.js';
import { classifyMessage } from './classification.js';
import { historySettings, MAX_HISTORY_TURN_TOKENS, selectHistory, type HistoryMessage } from './history.js';
import { classifyRequest, PROMPT_VERSION, safetyRequest, summaryRequest } from './prompts.js';

const same = (text: string) => text;
const student = (content: string): HistoryMessage => ({ role: 'student', kind: 'text', content });
const assistant = (content: string, kind: HistoryMessage['kind'] = 'answer'): HistoryMessage => ({ role: 'assistant', kind, content });
const wide = { maxTurns: 6, maxTokens: 10_000 };

describe('selectHistory', () => {
  it('keeps the last N turns, oldest first', () => {
    const messages = [student('one'), assistant('two'), student('three'), assistant('four'), student('five'), assistant('six')];
    expect(selectHistory(messages, { ...wide, maxTurns: 4 }, same)).toEqual([
      { role: 'student', content: 'three' },
      { role: 'assistant', content: 'four' },
      { role: 'student', content: 'five' },
      { role: 'assistant', content: 'six' },
    ]);
  });

  it('is empty when turned off or with no messages', () => {
    expect(selectHistory([student('hello')], { ...wide, maxTurns: 0 }, same)).toEqual([]);
    expect(selectHistory([], wide, same)).toEqual([]);
  });

  it('skips failures, consent replies and staff messages, and merges consecutive messages of one side', () => {
    const messages: HistoryMessage[] = [
      student('my scholarship'),
      assistant('Sorry, I could not answer', 'error'),
      student('it has not been paid'),
      { role: 'student', kind: 'consent_reply', content: 'I agree to share my request with X' },
      { role: 'staff', kind: 'text', content: 'internal' },
      assistant('Here is what I found'),
    ];
    expect(selectHistory(messages, wide, same)).toEqual([
      { role: 'student', content: 'my scholarship\nit has not been paid' },
      { role: 'assistant', content: 'Here is what I found' },
    ]);
  });

  it('always starts with a student message', () => {
    const messages = [student('one'), assistant('two'), student('three'), assistant('four')];
    // The last 3 would start with "two".
    expect(selectHistory(messages, { ...wide, maxTurns: 3 }, same).map((turn) => turn.content)).toEqual(['three', 'four']);
  });

  it('cuts long messages and drops the oldest ones until the history fits its token cap', () => {
    const long = `${'scholarship '.repeat(400)}end`;
    const [cut] = selectHistory([student(long)], wide, same);
    expect(cut.content.length).toBeLessThanOrEqual(MAX_HISTORY_TURN_TOKENS * 4);
    expect(cut.content.endsWith('…')).toBe(true);
    expect(cut.content.startsWith('scholarship scholarship')).toBe(true);

    // 100 tokens each, oldest dropped first.
    const messages = [student('a'.repeat(400)), assistant('b'.repeat(400)), student('c'.repeat(400)), assistant('d'.repeat(400))];
    const firsts = (maxTokens: number) => selectHistory(messages, { maxTurns: 6, maxTokens }, same).map((turn) => turn.content[0]);
    expect(firsts(400)).toEqual(['a', 'b', 'c', 'd']);
    expect(firsts(250)).toEqual(['c', 'd']);
    // b, c, d fit, but history never starts with the assistant.
    expect(firsts(350)).toEqual(['c', 'd']);
    expect(firsts(150)).toEqual([]);
  });

  it('redacts every message it keeps', () => {
    const redact = (text: string) => redactPii(text, { knownNames: ['Brenda Ngono'] }).text;
    const [turn] = selectHistory([student('I am Brenda, call me on 670 12 34 56')], wide, redact);
    expect(turn.content).not.toMatch(/Brenda|670/);
  });

  it('caps the history at a quarter of one call and a tenth of the turn budget', () => {
    expect(historySettings(6, { maxInputTokens: 6000, turnTokenBudget: 20_000 })).toEqual({ maxTurns: 6, maxTokens: 1500 });
    expect(historySettings(4, { maxInputTokens: 6000, turnTokenBudget: 5000 })).toEqual({ maxTurns: 4, maxTokens: 500 });
  });
});

const category = (slug: string, label: string, description: string): Category => ({
  slug,
  label,
  description,
  sensitivity: 'low',
  defaultUrgency: 'low',
  active: true,
  createdAt: new Date(),
  updatedAt: new Date(),
});
const categories = [
  category('housing', 'Housing and accommodation', 'Hostels, landlords, eviction, living conditions.'),
  category('financial', 'Fees and financial aid', 'Fees, scholarships, bursaries, financial hardship.'),
];
const history = [
  { role: 'student' as const, content: "It's about my scholarship." },
  { role: 'assistant' as const, content: 'What is happening with it?' },
];

describe('classifier prompts with history', () => {
  it('keep the category-line layout and pass earlier turns as history, not in the prompt text', () => {
    const request = classifyRequest("They still haven't paid.", categories, history);
    expect([...request.context!.matchAll(CATEGORY_LINE)].map((match) => match[1])).toEqual(['housing', 'financial']);
    expect(request.input).toBe("They still haven't paid.");
    expect(request.history).toEqual(history);
    expect(request.system).toMatch(/Earlier messages/);
    expect(request.context).not.toMatch(/scholarship\./);
    expect(classifyRequest('hi', categories).history).toBeUndefined();
    expect(safetyRequest('tonight', history).history).toEqual(history);
    expect(safetyRequest('hello').history).toBeUndefined();
    const summary = summaryRequest("They still haven't paid.", 'Fees', history);
    expect(summary.history).toEqual(history);
    expect(summary.input).toBe("They still haven't paid.");
    expect(summary.system).not.toMatch(/scholarship/);
    expect(summaryRequest('x', 'Fees').history).toBeUndefined();
  });

  it('are a new prompt version', () => {
    expect(PROMPT_VERSION).toMatch(/^agent-2026-12-v3\+/);
  });

  it('let the earlier turn decide a follow-up (fake model through LlmService)', async () => {
    const seen: ProviderChatRequest[] = [];
    class Spy extends FakeChatModel {
      override generateStructured<T extends Record<string, unknown>>(request: ProviderChatRequest, schema: Parameters<FakeChatModel['generateStructured']>[1]) {
        seen.push(request);
        return super.generateStructured<T>(request, schema as never);
      }
    }
    const settings: LlmSettings = {
      provider: 'fake',
      chatModel: 'sia-fake-chat-1',
      embeddingModel: 'sia-fake-embedding-1',
      dimensions: 64,
      timeoutMs: 1000,
      maxOutputTokens: 100,
      maxInputTokens: 6000,
      turnTokenBudget: 20_000,
      ragMinScore: 0.6,
    };
    const llm = new LlmService(new Spy(), new FakeEmbeddingModel(64), settings);
    const alone = await classifyMessage(llm, { text: "They still haven't paid." }, categories);
    const withHistory = await classifyMessage(llm, { text: "They still haven't paid.", history }, categories);
    expect(alone.category).toBeNull();
    expect(withHistory).toMatchObject({ category: 'financial', categoryLabel: 'Fees and financial aid', intent: 'question' });
    expect(seen.at(-1)?.history).toEqual(history);
  });
});
