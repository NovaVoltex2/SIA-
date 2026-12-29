import { LLM_ENV_KEYS, resolveLlmSettings } from './llm.config.js';

type LlmEnv = Parameters<typeof resolveLlmSettings>[0];
const env: LlmEnv = {
  ...(Object.fromEntries(Object.keys(LLM_ENV_KEYS).map((key) => [key, undefined])) as unknown as LlmEnv),
  NODE_ENV: 'development',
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
    });
    expect(resolveLlmSettings(env).providers.find(({ name }) => name === 'ollama')).toMatchObject({
      baseUrl: 'http://127.0.0.1:11434',
      timeoutMs: 120_000,
      options: { contextTokens: 8192 },
    });
  });

  it('lets embeddings use another provider, whose threshold then applies', () => {
    const settings = resolveLlmSettings({ ...env, LLM_PROVIDER: 'ollama', EMBEDDING_PROVIDER: 'fake' });
    expect(settings).toMatchObject({ provider: 'ollama', embeddingProvider: 'fake', ragMinScore: 0.6 });
    expect(() => resolveLlmSettings({ ...env, LLM_PROVIDER: 'ollama', EMBEDDING_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
  });

  it('allows any provider outside production, and only Gemini in production unless told otherwise', () => {
    expect(resolveLlmSettings(env).allowedProviders).toBeNull();
    const production = { ...env, NODE_ENV: 'production' as const, GEMINI_API_KEY: 'k', ANTHROPIC_API_KEY: 'a' };
    expect(resolveLlmSettings(production).allowedProviders).toEqual(['gemini']);
    expect(() => resolveLlmSettings({ ...production, LLM_PROVIDER: 'anthropic' })).toThrow(/AI_ALLOWED_PROVIDERS/);
    const allowed = { ...production, AI_ALLOWED_PROVIDERS: ['gemini', 'anthropic'] };
    expect(resolveLlmSettings({ ...allowed, LLM_PROVIDER: 'anthropic', EMBEDDING_PROVIDER: 'gemini' }).provider).toBe('anthropic');
    expect(() => resolveLlmSettings({ ...production, AI_ALLOWED_PROVIDERS: ['gemini', 'fake'] })).toThrow(/fake/);
  });

  it('takes any preset with its key and a model name, for chat and embeddings separately', () => {
    expect(() => resolveLlmSettings({ ...env, LLM_PROVIDER: 'groq', EMBEDDING_PROVIDER: 'fake' })).toThrow(/GROQ_API_KEY/);
    expect(() => resolveLlmSettings({ ...env, LLM_PROVIDER: 'groq', EMBEDDING_PROVIDER: 'fake', GROQ_API_KEY: 'k' })).toThrow(/LLM_MODEL/);
    const settings = resolveLlmSettings({
      ...env,
      LLM_PROVIDER: 'groq',
      LLM_MODEL: 'some-model',
      GROQ_API_KEY: 'k',
      EMBEDDING_PROVIDER: 'openai',
      EMBEDDING_MODEL: 'text-embedding-3-small',
      OPENAI_API_KEY: 'o',
    });
    expect(settings.defaults).toEqual({
      chat: { provider: 'groq', model: 'some-model' },
      embedding: { provider: 'openai', model: 'text-embedding-3-small', parameters: { dimensions: 768 } },
    });
    expect(() =>
      resolveLlmSettings({ ...env, EMBEDDING_PROVIDER: 'custom', EMBEDDING_MODEL: 'm' }),
    ).toThrow(/CUSTOM_AI_BASE_URL/);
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
