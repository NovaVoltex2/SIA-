import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AiUsageService } from '../src/ai/ai-usage.service.js';
import { AuditService } from '../src/audit/audit.service.js';
import { KnowledgeChunksRepository } from '../src/knowledge/knowledge-chunks.repository.js';
import { LlmService } from '../src/llm/llm.service.js';
import { RetrievalService } from '../src/knowledge/retrieval.service.js';
import { eventually, ownQueues, uploadKnowledge } from './support/knowledge.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

/**
 * The provider layer through the admin API: a provider registered at runtime (a stub speaking the
 * OpenAI API) answers students, falls back when it is down, is counted and priced; then the
 * knowledge base moves to its embedding model and back. Its own database: routes are one row for
 * the whole deployment, so on the shared one they would switch the other suites too.
 */
const KEY = 'sk-e2e-stub-0123456789';
const stub = await vi.hoisted(async () => {
  const { createServer } = await import('node:http');
  const state = { down: false, embeddingsLeft: Infinity, calls: [] as { path: string; body: any }[] };
  /** A bag of words, unlike the fake model's vectors but of the same size. */
  const embed = (text: string) => {
    const vector = Array.from({ length: 256 }, () => 0);
    for (const word of text.toLowerCase().match(/[a-z]{3,}/g) ?? []) {
      let hash = 7;
      for (const letter of word) hash = (hash * 31 + letter.charCodeAt(0)) % 256;
      vector[hash] += 1;
    }
    vector[0] += 0.01;
    return vector;
  };
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== 'Bearer sk-e2e-stub-0123456789') return send(401, { error: `bad key ${req.headers.authorization}` });
    if (req.url === '/v1/models') return send(200, { data: [{ id: 'stub-chat' }, { id: 'stub-embed' }] });
    const body = JSON.parse(raw);
    state.calls.push({ path: req.url!, body });
    if (state.down) return send(503, {});
    if (req.url === '/v1/embeddings') {
      if (state.embeddingsLeft-- <= 0) return send(400, {});
      return send(200, { data: body.input.map((text: string, index: number) => ({ index, embedding: embed(text) })), usage: { prompt_tokens: 10 } });
    }
    const usage = { prompt_tokens: 100, completion_tokens: 10 };
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello from the stub' }, finish_reason: 'stop' }] })}\n\n`);
      return res.end('data: [DONE]\n\n');
    }
    const properties = body.response_format?.json_schema?.schema?.properties;
    const value = properties && ('crisis' in properties ? { crisis: false, reason: 'none' } : { category: 'none', urgency: 'low', intent: 'other' });
    return send(200, { choices: [{ message: { content: value ? JSON.stringify(value) : 'Hello from the stub' }, finish_reason: 'stop' }], usage });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const uri = new URL(process.env.MONGODB_URI!);
  uri.pathname = `${uri.pathname}_ai_providers`;
  process.env.MONGODB_URI = uri.href;
  return { server, state, baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1` };
});

const AI = '/api/v1/admin/ai';
const FAKE_SPACE = 'fake/sia-fake-embedding-1@256#1';
const STUB_SPACE = 'stub/stub-embed@256#1';

describe('AI providers (e2e)', () => {
  let t: TestApp;
  let superAdmin: SignedInUser;
  let admin: SignedInUser;
  let student: SignedInUser;
  let queues: Awaited<ReturnType<typeof ownQueues>>;
  const db = () => t.app.get<Connection>(getConnectionToken());

  beforeAll(async () => {
    queues = await ownQueues('aiproviders');
    t = await createTestApp({ override: queues.override });
    superAdmin = await t.signedIn(['super_admin']);
    admin = await t.signedIn(['admin']);
    student = await t.signedIn(['student']);
  }, 60_000);
  afterAll(async () => {
    await db().dropDatabase();
    await t.app.close();
    await queues.remove();
    stub.server.closeAllConnections();
    stub.server.close();
  });

  const put = (path: string, body: object) => t.http.put(`${AI}${path}`).set(superAdmin.auth).send(body);
  const post = (path: string, body: object = {}) => t.http.post(`${AI}${path}`).set(superAdmin.auth).send(body);
  async function ask(text: string) {
    const created = await t.http.post('/api/v1/conversations').set(student.auth).send({}).expect(201);
    await t.http.post(`/api/v1/conversations/${created.body.id}/messages`).set(student.auth).send({ content: text }).expect(200);
    const row = await db().collection('conversation_messages').findOne({ role: 'assistant', conversationId: created.body.id });
    return row!.generation;
  }

  it('registers a provider, keeps its key secret and checks it', async () => {
    const chat = {
      name: 'stub-chat',
      capabilities: ['chat'],
      features: { streaming: true, structuredOutput: 'json_schema' },
      price: { inputPerMillion: 1000, outputPerMillion: 10_000 },
    };
    const embed = { name: 'stub-embed', capabilities: ['embedding'], features: { dimensions: [256] } };
    const wrong = await put('/providers/stub', { adapter: 'openai_compatible', baseUrl: stub.baseUrl, apiKey: 'sk-wrong', models: [chat, embed] }).expect(200);
    expect(wrong.body).toMatchObject({ name: 'stub', builtIn: false, hasKey: true, keySource: 'stored' });
    const refused = await post('/providers/stub/test').expect(200);
    expect(refused.body).toMatchObject({ ok: false, problem: expect.stringContaining('refused the API key') });
    expect(JSON.stringify([wrong.body, refused.body])).not.toContain('sk-wrong');
    await put('/routes/chat', { provider: 'stub', model: 'stub-chat' }).expect(409);

    await put('/providers/stub', { apiKey: KEY }).expect(200);
    expect((await post('/providers/stub/test').expect(200)).body).toMatchObject({ ok: true, models: ['stub-chat', 'stub-embed'] });
    const overview = await t.http.get(AI).set(superAdmin.auth).expect(200);
    expect(overview.body.routes).toContainEqual(expect.objectContaining({ capability: 'chat', provider: 'fake', source: 'environment' }));
    expect(JSON.stringify(overview.body)).not.toContain(KEY);
    expect(JSON.stringify(await db().collection('ai_providers').find().toArray())).not.toContain(KEY);
  });

  it('refuses what cannot work', async () => {
    await put('/routes/chat', { provider: 'stub', model: 'stub-embed' }).expect(409);
    await put('/routes/chat', { provider: 'stub', model: 'unheard-of' }).expect(409);
    await put('/routes/embedding', { provider: 'stub', model: 'stub-embed' }).expect(409);
    await put('/routes/telepathy', { provider: 'stub', model: 'stub-chat' }).expect(400);
    await put('/providers/openai', { baseUrl: stub.baseUrl }).expect(400);
    await put('/providers/leaky', { adapter: 'openai_compatible', baseUrl: 'https://user:pass@example.org/v1' }).expect(400);
  });

  it('answers students with it, falls back while it is down, and counts both', async () => {
    const route = { provider: 'stub', model: 'stub-chat', fallbacks: [{ provider: 'fake', model: 'sia-fake-chat-1' }] };
    expect((await put('/routes/chat', route).expect(200)).body).toMatchObject({ ...route, source: 'api', updatedBy: superAdmin.user.id });
    expect(await ask('Hello, reach me on 670 12 34 56')).toMatchObject({ provider: 'stub', chatModel: 'stub-chat' });
    expect(stub.state.calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(stub.state.calls)).not.toContain('670 12 34 56');
    await put('/providers/stub', { enabled: false }).expect(409);

    stub.state.down = true;
    const generation = await ask('Hello again');
    stub.state.down = false;
    expect(generation).toMatchObject({ provider: 'fake', chatModel: 'sia-fake-chat-1' });
    expect(generation.calls[0]).toMatchObject({ provider: 'fake', fallback: true });

    await t.app.get(AiUsageService).flush();
    const { body } = await t.http.get(`${AI}/usage?days=2`).set(superAdmin.auth).expect(200);
    const used = body.items.find((item: any) => item.model === 'stub-chat');
    expect(used).toMatchObject({ capability: 'chat', provider: 'stub', errors: { unavailable: expect.any(Number) } });
    expect(used.requests).toBeGreaterThan(used.failures);
    expect(used.estimatedCostUsd).toBeGreaterThan(0);
    expect(body.items.find((item: any) => item.model === 'sia-fake-chat-1')).toMatchObject({ estimatedCostUsd: null });

    await t.http.delete(`${AI}/routes/chat`).set(superAdmin.auth).expect(200);
    expect(await ask('Hello')).toMatchObject({ provider: 'fake' });
  });

  it('moves the knowledge base to another embedding model without a gap, and back', async () => {
    const institution = 'e2eai';
    const add = async (title: string, text: string) => {
      const { id } = await uploadKnowledge(t, admin, { title, institution }, { filename: 'a.md', contentType: 'text/markdown', body: Buffer.from(`# ${title}\n\n${text}`) });
      await eventually(async () => (await t.http.get(`/api/v1/admin/knowledge/${id}`).set(admin.auth)).body.status === 'ready');
      await t.http.post(`/api/v1/admin/knowledge/${id}/publish`).set(admin.auth).expect(200);
      return id;
    };
    const finds = (id: string, query: string) =>
      eventually(async () => (await t.app.get(RetrievalService).search(query, { institution })).some((hit) => hit.documentId === id), 60_000);
    const status = async () => (await t.http.get(`${AI}/embeddings`).set(superAdmin.auth).expect(200)).body;
    const space = async (id: string) => (await status()).spaces.find((candidate: any) => candidate.id === id);

    const fees = await add('Tuition fees', 'Tuition fees must be paid before the first of October at the bursary office.');
    expect(await finds(fees, 'When must tuition fees be paid?')).toBe(true);
    await post('/embeddings/activate', { space: STUB_SPACE }).expect(404);

    // The trial call passes, then the provider refuses: nothing changes for students.
    stub.state.embeddingsLeft = 1;
    const target = { provider: 'stub', model: 'stub-embed', dimensions: 256, minScore: 0.55 };
    await post('/embeddings/reindex', { ...target, dimensions: 512 }).expect(409);
    await post('/embeddings/reindex', target).expect(202);
    expect(await eventually(async () => (await space(STUB_SPACE)).lastError)).toMatch(/refused the request/);
    expect(await status()).toMatchObject({ active: FAKE_SPACE });
    expect((await post('/embeddings/activate', { space: STUB_SPACE }).expect(409)).body.message).toMatch(/1 chunks/);
    expect(await finds(fees, 'When must tuition fees be paid?')).toBe(true);

    stub.state.embeddingsLeft = Infinity;
    await post('/embeddings/reindex', target).expect(202);
    expect(await eventually(async () => (await space(STUB_SPACE)).status === 'ready', 60_000)).toBe(true);
    expect((await post('/embeddings/activate', { space: STUB_SPACE }).expect(200)).body.active).toBe(STUB_SPACE);
    expect(await finds(fees, 'When must tuition fees be paid?')).toBe(true);
    const document = await t.http.get(`/api/v1/admin/knowledge/${fees}`).set(admin.auth).expect(200);
    expect(document.body).toMatchObject({ embeddingModel: 'stub-embed', published: true });

    // New documents reach the previous model too, so going back loses nothing.
    const library = await add('Library hours', 'The library opens at eight and closes at ten every evening.');
    expect(await finds(library, 'When does the library open?')).toBe(true);
    expect(await eventually(async () => (await space(FAKE_SPACE)).missing === 0)).toBe(true);
    await post('/embeddings/discard', { space: STUB_SPACE }).expect(409);
    await post('/embeddings/activate', { space: FAKE_SPACE }).expect(200);
    expect(await finds(library, 'When does the library open?')).toBe(true);

    const left = await post('/embeddings/discard', { space: STUB_SPACE }).expect(200);
    expect(left.body.spaces.map(({ id }: any) => id)).toEqual([FAKE_SPACE]);
    expect(await db().collection('knowledge_chunks').countDocuments({ embeddingSpace: STUB_SPACE })).toBe(0);
  }, 240_000);

  it('recognises chunks stored before their embedding model was recorded, and only those', async () => {
    const chunks = db().collection('knowledge_chunks');
    const documents = db().collection('knowledge_documents');
    const [known, other] = await documents.find().toArray();
    await documents.updateOne({ _id: other._id }, { $set: { embeddingModel: 'some-earlier-model' } });
    await chunks.updateMany({}, { $unset: { embeddingSpace: '' } });
    const { space } = await t.app.get(LlmService).currentEmbeddings();
    await t.app.get(KnowledgeChunksRepository).labelUnmarked(space);
    expect(await chunks.distinct('embeddingSpace', { documentId: String(known._id) })).toEqual([FAKE_SPACE]);
    expect(await chunks.distinct('embeddingSpace', { documentId: String(other._id) })).toEqual(['legacy:some-earlier-model']);
    const { body } = await t.http.get(`${AI}/embeddings`).set(superAdmin.auth).expect(200);
    expect(body.spaces).toContainEqual(expect.objectContaining({ id: FAKE_SPACE, status: 'active', missing: 1 }));
    expect(body.spaces).toContainEqual(expect.objectContaining({ id: 'legacy:some-earlier-model', status: 'unused' }));
  });

  it('records every change in the audit trail, without keys', async () => {
    await t.app.get(AuditService).flush();
    const { body } = await t.http.get('/api/v1/admin/audit-logs?limit=100').set(superAdmin.auth).expect(200);
    const actions = body.items.map((item: any) => item.action);
    for (const action of ['ai_provider.saved', 'ai_route.changed', 'ai_route.reset', 'ai_embeddings.reindex_started', 'ai_embeddings.activated', 'ai_embeddings.discarded']) {
      expect(actions).toContain(action);
    }
    expect(JSON.stringify(body)).not.toMatch(/sk-e2e|sk-wrong/);
    await t.http.delete(`${AI}/providers/stub`).set(superAdmin.auth).expect(204);
    await post('/providers/stub/test').expect(404);
  });
});
