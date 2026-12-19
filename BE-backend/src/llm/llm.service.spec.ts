import { FakeChatModel } from './fake-chat.model.js';
import { FakeEmbeddingModel } from './fake-embedding.model.js';
import type { LlmSettings } from './llm.config.js';
import { LlmService } from './llm.service.js';
import { ChatModel, LlmBudgetExceededError, LlmTimeoutError, type LlmCallRecord, type ProviderChatRequest } from './llm.types.js';
import { TokenBudget } from './token-budget.js';

const settings: LlmSettings = {
  provider: 'fake',
  chatModel: 'sia-fake-chat-1',
  embeddingModel: 'sia-fake-embedding-1',
  dimensions: 64,
  timeoutMs: 1000,
  maxOutputTokens: 100,
  maxInputTokens: 500,
  turnTokenBudget: 10_000,
  ragMinScore: 0.6,
};

class SpyChat extends FakeChatModel {
  seen: ProviderChatRequest[] = [];
  override async generate(request: ProviderChatRequest) {
    this.seen.push(request);
    return super.generate(request);
  }
}

describe('LlmService', () => {
  it('redacts the student text and history, not the trusted context, before the model sees it', async () => {
    const chat = new SpyChat();
    const llm = new LlmService(chat, new FakeEmbeddingModel(64), settings);
    await llm.complete(
      {
        task: 'answer',
        system: 'sys',
        context: '[1] Office\nCall the office on +237 222 33 44 55.',
        input: 'I am Brenda, call me on 670 12 34 56 or brenda@example.cm',
        history: [{ role: 'student', content: 'my matricule is SC20A123' }],
      },
      { knownNames: ['Brenda Ngono'] },
    );
    const sent = chat.seen[0];
    expect(sent.input).toBe('I am [NAME], call me on [PHONE] or [EMAIL]');
    expect(sent.history?.[0].content).toBe('my matricule is [MATRICULE]');
    expect(sent.context).toContain('+237 222 33 44 55');
    expect(sent.maxOutputTokens).toBe(100);
  });

  it('records provider, model, task and usage of every call', async () => {
    const llm = new LlmService(new FakeChatModel(), new FakeEmbeddingModel(64), settings);
    const records: LlmCallRecord[] = [];
    await llm.complete({ task: 'answer', system: 's', input: 'hello' }, { records });
    expect(records).toEqual([
      expect.objectContaining({ task: 'answer', provider: 'fake', model: 'sia-fake-chat-1', outputTokens: expect.any(Number) }),
    ]);
  });

  it('trims the input to the token limit, dropping old history first', async () => {
    const chat = new SpyChat();
    const llm = new LlmService(chat, new FakeEmbeddingModel(64), settings);
    await llm.complete({
      task: 'answer',
      system: 's',
      context: 'c'.repeat(4000),
      input: 'question',
      history: [{ role: 'student', content: 'old '.repeat(300) }],
    });
    const sent = chat.seen[0];
    expect(sent.history).toEqual([]);
    expect(sent.input).toBe('question');
    expect((sent.system + sent.context + sent.input).length / 4).toBeLessThanOrEqual(501);
  });

  it('refuses a call that does not fit the turn budget, and charges real usage', async () => {
    const llm = new LlmService(new FakeChatModel(), new FakeEmbeddingModel(64), settings);
    const budget = new TokenBudget(150);
    await llm.complete({ task: 'answer', system: 's', input: 'hi' }, { budget });
    expect(budget.spent).toBeGreaterThan(0);
    expect(budget.spent).toBeLessThan(50);
    const small = new TokenBudget(50);
    await expect(llm.complete({ task: 'answer', system: 's', input: 'hi' }, { budget: small })).rejects.toBeInstanceOf(
      LlmBudgetExceededError,
    );
  });

  it('aborts a call that takes longer than the timeout', async () => {
    class SlowChat extends FakeChatModel {
      override generate(request: ProviderChatRequest) {
        return new Promise<never>((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('aborted'))));
      }
    }
    const llm = new LlmService(new SlowChat() as ChatModel, new FakeEmbeddingModel(64), { ...settings, timeoutMs: 1000 });
    vi.useFakeTimers();
    try {
      const call = llm.complete({ task: 'answer', system: 's', input: 'hi' });
      const assertion = expect(call).rejects.toBeInstanceOf(LlmTimeoutError);
      await vi.advanceTimersByTimeAsync(1001);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
