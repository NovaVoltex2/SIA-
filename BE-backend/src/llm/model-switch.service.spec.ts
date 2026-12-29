import { FakeEmbeddingModel } from './fake-embedding.model.js';
import type { LlmModelSettings } from './llm.config.js';
import { LlmService } from './llm.service.js';
import { MODEL_CHOICE_TTL_MS, ModelSwitchService } from './model-switch.service.js';
import { SwitchableChatModel } from './switchable-chat.model.js';

const settings: LlmModelSettings = {
  provider: 'fake',
  embeddingProvider: 'fake',
  apiKey: 'k',
  chatModel: 'fake-chat',
  chatModels: { fake: 'fake-chat', gemini: 'gemini-chat', ollama: 'local-chat' },
  embeddingModel: 'fake-embedding',
  allowedProviders: ['gemini', 'ollama', 'fake'],
  ollama: { baseUrl: 'http://127.0.0.1:1', keepAlive: '10m', contextTokens: 4096, timeoutMs: 90_000 },
  dimensions: 64,
  timeoutMs: 1000,
  maxOutputTokens: 100,
  maxInputTokens: 500,
  turnTokenBudget: 10_000,
  ragMinScore: 0.6,
};

function setup(overrides: Partial<LlmModelSettings> = {}) {
  const db: { row: any; fail: boolean } = { row: null, fail: false };
  const lean = vi.fn(async () => {
    if (db.fail) throw new Error('down');
    return db.row;
  });
  const rows = {
    findById: () => ({ lean }),
    updateOne: vi.fn(async (_: unknown, update: any) => void (db.row = update.$set)),
    deleteOne: vi.fn(async () => void (db.row = null)),
  };
  const service = new ModelSwitchService(rows as any, { ...settings, ...overrides });
  return { service, db, lean, rows };
}

describe('ModelSwitchService', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  it('uses the environment default until a provider is picked, then the pick, then the default again', async () => {
    const { service } = setup();
    expect((await service.current()).provider).toBe('fake');
    expect(await service.use('gemini', 'u1')).toMatchObject({ provider: 'gemini', model: 'gemini-chat', source: 'api', updatedBy: 'u1' });
    expect((await service.current()).provider).toBe('gemini');
    expect(await service.reset()).toMatchObject({ provider: 'fake', source: 'environment' });
  });

  it("follows another instance's switch after a few seconds, reading the database once per period", async () => {
    const { service, db, lean } = setup();
    await Promise.all([service.current(), service.current()]);
    db.row = { provider: 'ollama', updatedBy: 'u', updatedAt: new Date() };
    expect((await service.current()).provider).toBe('fake');
    expect(lean).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + MODEL_CHOICE_TTL_MS);
    expect((await service.current()).provider).toBe('ollama');
  });

  it('keeps the last choice while the database is down', async () => {
    const { service, db } = setup();
    await service.use('gemini', 'u1');
    db.fail = true;
    vi.setSystemTime(Date.now() + MODEL_CHOICE_TTL_MS);
    expect((await service.current()).provider).toBe('gemini');
  });

  it("refuses a provider that isn't allowed or ready, and ignores a stored one", async () => {
    const { service, db, rows } = setup({ provider: 'gemini', allowedProviders: ['gemini'] });
    await expect(service.use('ollama', 'u1')).rejects.toThrow(/can't be used here/);
    db.row = { provider: 'ollama', updatedBy: 'u', updatedAt: new Date() };
    expect((await service.current()).provider).toBe('gemini');
    await expect(setup().service.use('ollama', 'u1')).rejects.toThrow(/not reachable/);
    expect(rows.updateOne).not.toHaveBeenCalled();
  });

  it("gives LlmService the picked model, with that provider's own time limit", async () => {
    const { service, db } = setup();
    const llm = new LlmService(new SwitchableChatModel(service), new FakeEmbeddingModel(64), settings);
    expect(await llm.chatTimeoutMs()).toBe(1000);
    const records: any[] = [];
    await llm.complete({ task: 'answer', system: 's', input: 'hello' }, { records });
    expect(records[0]).toMatchObject({ provider: 'fake', model: 'fake-chat' });
    db.row = { provider: 'ollama', updatedBy: 'u', updatedAt: new Date() };
    vi.setSystemTime(Date.now() + MODEL_CHOICE_TTL_MS);
    expect(await llm.chatTimeoutMs()).toBe(90_000);
    await expect(llm.complete({ task: 'answer', system: 's', input: 'hello' }, { records })).rejects.toThrow(/not reachable/);
    expect(records[1]).toMatchObject({ provider: 'ollama', model: 'local-chat' });
  });
});
