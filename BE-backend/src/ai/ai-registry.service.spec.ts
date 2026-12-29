import { envSchema } from '../config/env.schema.js';
import { LLM_ENV_KEYS, resolveLlmSettings, type LlmModelSettings } from '../llm/llm.config.js';
import { LlmService } from '../llm/llm.service.js';
import { ModelSwitchService } from '../llm/model-switch.service.js';
import { AI_CONFIG_TTL_MS, AiRegistry } from './ai-registry.service.js';
import type { ModelSpec } from './ai.types.js';
import { ProviderRunner } from './provider-runner.js';
import { CurrentChatModel, CurrentEmbeddingModel } from './routed-models.js';

/** Just enough of a Mongoose model: rows by `_id`, `$set` and `$unset`. */
function table() {
  const rows = new Map<string, any>();
  const state = { fail: false, reads: 0 };
  return {
    rows,
    state,
    model: {
      find: () => ({
        lean: async () => {
          state.reads++;
          if (state.fail) throw new Error('down');
          return structuredClone([...rows.values()]);
        },
      }),
      updateOne: async ({ _id }: { _id: string }, { $set = {}, $unset = {} }: any) => {
        const row = { ...rows.get(_id), _id, ...$set };
        for (const field of Object.keys($unset)) delete row[field];
        rows.set(_id, row);
      },
      deleteOne: async ({ _id }: { _id: string }) => void rows.delete(_id),
    },
  };
}

const encryption = {
  encrypt: (text: string, context: string) => `enc:${context}:${Buffer.from(text).toString('base64')}`,
  decrypt: (text: string, context: string) => {
    if (!text.startsWith(`enc:${context}:`)) throw new Error('wrong context');
    return Buffer.from(text.split(':').at(-1)!, 'base64').toString();
  },
};
const base = {
  NODE_ENV: 'test',
  LLM_PROVIDER: 'fake',
  OLLAMA_BASE_URL: 'http://127.0.0.1:1',
  OLLAMA_CHAT_MODEL: 'local-chat',
  OLLAMA_TIMEOUT_MS: 90_000,
  LLM_TIMEOUT_MS: 1000,
};
const settingsFor = (env: Record<string, unknown> = {}): LlmModelSettings => resolveLlmSettings(envSchema.pick(LLM_ENV_KEYS).parse({ ...base, ...env }));

function setup(settings = settingsFor()) {
  const providers = table();
  const routes = table();
  const registry = new AiRegistry(providers.model as any, routes.model as any, settings, encryption as any);
  return { registry, providers, routes, settings, switcher: new ModelSwitchService(registry, settings) };
}
const model = (name: string, over: Partial<ModelSpec> = {}): ModelSpec => ({
  name,
  capabilities: ['chat'],
  features: { streaming: true, structuredOutput: 'prompt' },
  ...over,
});
/** A registered provider whose check is skipped: these tests are about configuration. */
async function withAcme(models: ModelSpec[] = [model('m')], env = {}) {
  const context = setup(settingsFor(env));
  await context.registry.saveProvider('acme', { adapter: 'openai_compatible', baseUrl: 'https://acme.example/v1/', apiKey: 'sk-acme', models }, 'u1');
  vi.spyOn(context.registry, 'availability').mockResolvedValue(null);
  return context;
}

describe('AiRegistry', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  it('stores keys encrypted for their provider and never shows them', async () => {
    const { registry, providers } = await withAcme();
    expect(providers.rows.get('acme')).toMatchObject({ baseUrl: 'https://acme.example/v1', apiKey: expect.stringMatching(/^enc:ai_provider:acme:/) });
    const overview = await registry.overview();
    expect(overview.providers.find(({ name }) => name === 'acme')).toMatchObject({ ready: true, hasKey: true, keySource: 'stored' });
    expect(JSON.stringify(overview)).not.toContain('sk-acme');
    expect(JSON.stringify(overview)).not.toContain('enc:');
  });

  it("forgets a key when the provider's address changes", async () => {
    const { registry, providers } = await withAcme();
    await registry.saveProvider('acme', { baseUrl: 'https://elsewhere.example' }, 'u1');
    expect(providers.rows.get('acme')).not.toHaveProperty('apiKey');
    expect(await registry.provider('acme')).toMatchObject({ hasKey: false });
  });

  it('keeps built-in addresses fixed and checks new providers', async () => {
    const { registry } = setup();
    await expect(registry.saveProvider('openai', { baseUrl: 'https://evil.example' }, 'u')).rejects.toThrow(/built in/);
    await expect(registry.saveProvider('new', { adapter: 'openai_compatible' }, 'u')).rejects.toThrow(/baseUrl/);
    await expect(registry.saveProvider('new', { adapter: 'nope', baseUrl: 'https://x.example' }, 'u')).rejects.toThrow(/adapter must be/);
    await expect(registry.saveProvider('new', { adapter: 'anthropic', baseUrl: 'https://x.example' }, 'u')).rejects.toThrow(/adapter must be/);
  });

  it('routes a capability with settings and fallbacks, and back to the environment', async () => {
    const { registry } = await withAcme();
    await registry.saveRoute('chat', { provider: 'acme', model: 'm', parameters: { temperature: 0.1 } }, [{ provider: 'fake', model: 'sia-fake-chat-1' }], 'u1');
    const targets = (await registry.targets('chat'))!;
    expect(targets.map(({ provider, model: spec }) => `${provider.name}/${spec.name}`)).toEqual(['acme/m', 'fake/sia-fake-chat-1']);
    expect(targets[0].parameters).toEqual({ temperature: 0.1 });
    expect(await registry.resetRoute('chat')).toMatchObject({ provider: 'fake', source: 'environment' });
    expect(await registry.targets('rerank')).toBeNull();
  });

  it.each([
    ['an unregistered model', 'other', /not registered/],
    ['a model without streaming', 'silent', /can't stream/],
    ['a model without structured output', 'plain', /structured output/],
    ['a small context window', 'small', /reads 1000 tokens/],
    ['a model for something else', 'embedder', /not registered for chat/],
  ])('refuses %s, as main model and as fallback', async (_, name, problem) => {
    const { registry, routes } = await withAcme([
      model('silent', { features: { structuredOutput: 'prompt' } }),
      model('plain', { features: { streaming: true, structuredOutput: 'none' } }),
      model('small', { features: { streaming: true, structuredOutput: 'prompt', contextTokens: 1000 } }),
      model('embedder', { capabilities: ['embedding'], features: {} }),
    ]);
    const target = { provider: 'acme', model: name };
    await expect(registry.saveRoute('chat', target, [], 'u')).rejects.toThrow(problem);
    await expect(registry.saveRoute('chat', { provider: 'fake', model: 'sia-fake-chat-1' }, [target], 'u')).rejects.toThrow(problem);
    expect(routes.rows.size).toBe(0);
  });

  it('never lets embeddings fall back, and checks their size', async () => {
    const { registry } = await withAcme([model('e', { capabilities: ['embedding'], features: { dimensions: [384] } })]);
    const target = { provider: 'acme', model: 'e', parameters: { dimensions: 384 } };
    await expect(registry.saveRoute('embedding', target, [{ provider: 'fake', model: 'sia-fake-embedding-1' }], 'u')).rejects.toThrow(/fallbacks/);
    await expect(registry.targetFor('embedding', { ...target, parameters: { dimensions: 768 } })).rejects.toThrow(/384/);
    const { client } = await registry.targetFor('embedding', target);
    expect(client.space.id).toBe('acme/e@384#1');
  });

  it('refuses to disable, remove or strip a provider that is serving', async () => {
    const { registry } = await withAcme();
    await registry.saveRoute('chat', { provider: 'acme', model: 'm' }, [], 'u');
    await expect(registry.saveProvider('acme', { enabled: false }, 'u')).rejects.toThrow(/serves chat/);
    await expect(registry.saveProvider('acme', { models: [] }, 'u')).rejects.toThrow(/serves chat/);
    await expect(registry.removeProvider('acme')).rejects.toThrow(/serves chat/);
    await registry.resetRoute('chat');
    await registry.removeProvider('acme');
    expect(registry.knows('acme')).toBe(false);
  });

  it('uses only allowed providers, even for a stored route', async () => {
    const { registry, routes } = setup(settingsFor({ AI_ALLOWED_PROVIDERS: 'fake' }));
    routes.rows.set('chat', { _id: 'chat', provider: 'ollama', updatedBy: 'u', updatedAt: new Date() });
    expect((await registry.targets('chat'))![0].provider.name).toBe('fake');
    expect(await registry.checkProvider('ollama')).toMatchObject({ ok: false, problem: expect.stringContaining('AI_ALLOWED_PROVIDERS') });
  });
});

/** `/admin/ai-model`, from before `/admin/ai`: same behaviour, now over the registry. */
describe('ModelSwitchService', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());
  const pick = (provider: string) => ({ _id: 'chat', provider, updatedBy: 'u', updatedAt: new Date() });
  const serving = async (registry: AiRegistry) => (await registry.targets('chat'))![0].provider.name;

  it('uses the environment default until a provider is picked, then the pick, then the default again', async () => {
    const { switcher, registry } = await withAcme();
    expect(await serving(registry)).toBe('fake');
    expect(await switcher.use('acme', 'u1')).toMatchObject({ provider: 'acme', model: 'm', source: 'api', updatedBy: 'u1' });
    expect(await serving(registry)).toBe('acme');
    expect(await switcher.reset()).toMatchObject({ provider: 'fake', source: 'environment' });
  });

  it("follows another instance's switch after a few seconds, reading the database once per period", async () => {
    const { registry, routes } = setup();
    await Promise.all([serving(registry), serving(registry)]);
    routes.rows.set('chat', pick('ollama')); // a row from before models could be picked
    expect(await serving(registry)).toBe('fake');
    expect(routes.state.reads).toBe(1);
    vi.setSystemTime(Date.now() + AI_CONFIG_TTL_MS);
    expect((await registry.targets('chat'))![0].model.name).toBe('local-chat');
  });

  it('keeps the last choice while the database is down', async () => {
    const { registry, routes } = setup();
    routes.rows.set('chat', pick('ollama'));
    expect(await serving(registry)).toBe('ollama');
    routes.state.fail = true;
    vi.setSystemTime(Date.now() + AI_CONFIG_TTL_MS);
    expect(await serving(registry)).toBe('ollama');
  });

  it("refuses a provider that isn't known, allowed or reachable", async () => {
    await expect(setup().switcher.use('nobody', 'u1')).rejects.toThrow(/no provider/);
    await expect(setup(settingsFor({ AI_ALLOWED_PROVIDERS: 'fake' })).switcher.use('ollama', 'u1')).rejects.toThrow(/can't be used here/);
    await expect(setup().switcher.use('ollama', 'u1')).rejects.toThrow(/not reachable/);
  });

  it("gives LlmService the picked model, with that provider's own time limit", async () => {
    const { registry, routes, settings } = setup();
    const runner = new ProviderRunner();
    const llm = new LlmService(new CurrentChatModel(registry, runner), new CurrentEmbeddingModel(registry, runner), settings);
    const records: any[] = [];
    await llm.complete({ task: 'answer', system: 's', input: 'hello' }, { records });
    expect(records[0]).toMatchObject({ provider: 'fake', model: 'sia-fake-chat-1' });
    expect(await llm.chatTimeoutMs()).toBe(1000);
    routes.rows.set('chat', { ...pick('ollama'), fallbacks: [{ provider: 'fake', model: 'sia-fake-chat-1' }] });
    vi.setSystemTime(Date.now() + AI_CONFIG_TTL_MS);
    expect(await llm.chatTimeoutMs()).toBe(91_000);
    await llm.complete({ task: 'answer', system: 's', input: 'hello' }, { records });
    expect(records[1]).toMatchObject({ provider: 'fake', model: 'sia-fake-chat-1', fallback: true });
    routes.rows.set('chat', pick('ollama'));
    vi.setSystemTime(Date.now() + AI_CONFIG_TTL_MS);
    await expect(llm.complete({ task: 'answer', system: 's', input: 'hello' }, { records })).rejects.toThrow(/not reachable/);
    expect(records[2]).toMatchObject({ provider: 'ollama', model: 'local-chat' });
    expect((await llm.embedQuery('hello')).space.id).toBe('fake/sia-fake-embedding-1@768#1');
  });
});
