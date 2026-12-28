import { resolveLlmSettings } from './llm.config.js';

const env = {
  NODE_ENV: 'development' as const,
  LLM_PROVIDER: undefined,
  GEMINI_API_KEY: undefined,
  GEMINI_CHAT_MODEL: 'gemini-2.5-flash',
  GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
  EMBEDDING_DIMENSIONS: 768,
  LLM_TIMEOUT_MS: 20_000,
  LLM_MAX_OUTPUT_TOKENS: 1024,
  LLM_MAX_INPUT_TOKENS: 6000,
  LLM_TURN_TOKEN_BUDGET: 20_000,
  RAG_MIN_SCORE: undefined,
};

describe('resolveLlmSettings', () => {
  it('uses the fake provider by default outside production', () => {
    expect(resolveLlmSettings(env)).toMatchObject({ provider: 'fake', chatModel: 'sia-fake-chat-1', dimensions: 768 });
    expect(resolveLlmSettings({ ...env, NODE_ENV: 'test' }).provider).toBe('fake');
  });

  it('uses Gemini with its configured model names when asked and keyed', () => {
    const settings = resolveLlmSettings({ ...env, LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' });
    expect(settings).toMatchObject({
      provider: 'gemini',
      apiKey: 'k',
      chatModel: 'gemini-2.5-flash',
      embeddingModel: 'gemini-embedding-001',
    });
  });

  it('defaults the relevance threshold per provider unless RAG_MIN_SCORE is set', () => {
    expect(resolveLlmSettings(env).ragMinScore).toBe(0.6);
    expect(resolveLlmSettings({ ...env, LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' }).ragMinScore).toBe(0.7);
    expect(resolveLlmSettings({ ...env, RAG_MIN_SCORE: 0.42 }).ragMinScore).toBe(0.42);
  });

  it('refuses Gemini without a key', () => {
    expect(() => resolveLlmSettings({ ...env, LLM_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
  });

  it('refuses the fake model in production, and production without a key', () => {
    expect(() => resolveLlmSettings({ ...env, NODE_ENV: 'production', LLM_PROVIDER: 'fake' })).toThrow(/production/);
    expect(() => resolveLlmSettings({ ...env, NODE_ENV: 'production' })).toThrow(/GEMINI_API_KEY/);
    expect(resolveLlmSettings({ ...env, NODE_ENV: 'production', GEMINI_API_KEY: 'k' }).provider).toBe('gemini');
  });
});
