import { resolveLlmSettings } from './llm.config.js';

const env = {
  NODE_ENV: 'development' as const,
  LLM_PROVIDER: undefined,
  EMBEDDING_PROVIDER: undefined,
  GEMINI_API_KEY: undefined,
  GEMINI_CHAT_MODEL: 'gemini-2.5-flash',
  GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  OLLAMA_CHAT_MODEL: 'local-chat',
  OLLAMA_EMBEDDING_MODEL: 'local-embedding',
  OLLAMA_CONTEXT_TOKENS: 8192,
  OLLAMA_TIMEOUT_MS: 120_000,
  OLLAMA_KEEP_ALIVE: '10m',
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

  it('uses the local models for chat and embeddings when LLM_PROVIDER is ollama', () => {
    expect(resolveLlmSettings({ ...env, LLM_PROVIDER: 'ollama' })).toMatchObject({
      provider: 'ollama',
      chatModel: 'local-chat',
      embeddingProvider: 'ollama',
      embeddingModel: 'local-embedding',
      ollama: { baseUrl: 'http://127.0.0.1:11434', contextTokens: 8192, timeoutMs: 120_000 },
    });
  });

  it('lets embeddings use another provider, whose threshold then applies', () => {
    const settings = resolveLlmSettings({ ...env, LLM_PROVIDER: 'ollama', EMBEDDING_PROVIDER: 'fake' });
    expect(settings).toMatchObject({ provider: 'ollama', embeddingProvider: 'fake', ragMinScore: 0.6 });
    expect(() => resolveLlmSettings({ ...env, LLM_PROVIDER: 'ollama', EMBEDDING_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
  });

  it('allows switching only to providers that can work here, and only Gemini in production', () => {
    expect(resolveLlmSettings(env).allowedProviders).toEqual(['ollama', 'fake']);
    expect(resolveLlmSettings({ ...env, GEMINI_API_KEY: 'k' }).allowedProviders).toEqual(['gemini', 'ollama', 'fake']);
    expect(resolveLlmSettings({ ...env, NODE_ENV: 'production', GEMINI_API_KEY: 'k' }).allowedProviders).toEqual(['gemini']);
  });

  it('refuses local models in production, for chat and for embeddings', () => {
    const production = { ...env, NODE_ENV: 'production' as const, GEMINI_API_KEY: 'k' };
    expect(() => resolveLlmSettings({ ...production, LLM_PROVIDER: 'ollama' })).toThrow(/production/);
    expect(() => resolveLlmSettings({ ...production, EMBEDDING_PROVIDER: 'ollama' })).toThrow(/EMBEDDING_PROVIDER.*production/);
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
