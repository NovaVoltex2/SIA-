import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AuditService } from '../src/audit/audit.service.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

/**
 * Switching the chat model through the API, against a stub Ollama. Its own database: the choice
 * is one row for the whole deployment, so on the shared one it would switch the other suites too.
 */
const ollama = await vi.hoisted(async () => {
  const { createServer } = await import('node:http');
  const chats: any[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'stub-chat:latest' }] }));
    const body = JSON.parse(raw);
    chats.push(body);
    const properties = body.format?.properties ?? {};
    const value = 'crisis' in properties
      ? { crisis: false, reason: 'none' }
      : { category: 'none', urgency: 'low', intent: 'other' };
    return res.end(JSON.stringify({ message: { content: body.format ? JSON.stringify(value) : 'Hello' }, done: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const uri = new URL(process.env.MONGODB_URI!);
  uri.pathname = `${uri.pathname}_ai_model`;
  process.env.MONGODB_URI = uri.href;
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.OLLAMA_CHAT_MODEL = 'stub-chat';
  return { server, chats };
});

const URL_PATH = '/api/v1/admin/ai-model';

describe('AI model switch (e2e)', () => {
  let t: TestApp;
  let superAdmin: SignedInUser;
  let student: SignedInUser;

  beforeAll(async () => {
    t = await createTestApp();
    superAdmin = await t.signedIn(['super_admin']);
    student = await t.signedIn(['student']);
  });
  afterAll(async () => {
    await t.app.get<Connection>(getConnectionToken()).dropDatabase();
    await t.app.close();
    ollama.server.close();
  });

  async function ask(text: string) {
    const created = await t.http.post('/api/v1/conversations').set(student.auth).send({}).expect(201);
    await t.http.post(`/api/v1/conversations/${created.body.id}/messages`).set(student.auth).send({ content: text }).expect(200);
    const row = await t.app
      .get<Connection>(getConnectionToken())
      .collection('conversation_messages')
      .findOne({ role: 'assistant', conversationId: created.body.id });
    return row!.generation;
  }

  it('starts on the environment default and says what is ready', async () => {
    const { body } = await t.http.get(URL_PATH).set(superAdmin.auth).expect(200);
    expect(body).toMatchObject({ provider: 'fake', source: 'environment', embeddings: { provider: 'fake' } });
    expect(body.options).toContainEqual({ provider: 'ollama', model: 'stub-chat', ready: true });
  });

  it('switches the model that answers students, without a restart, and back', async () => {
    const switched = await t.http.put(URL_PATH).set(superAdmin.auth).send({ provider: 'ollama' }).expect(200);
    expect(switched.body).toMatchObject({ provider: 'ollama', model: 'stub-chat', source: 'api', updatedBy: superAdmin.user.id });
    expect(await ask('Hello, reach me on 670 12 34 56')).toMatchObject({ provider: 'ollama', chatModel: 'stub-chat' });
    expect(ollama.chats.length).toBeGreaterThan(0);
    expect(JSON.stringify(ollama.chats)).not.toContain('670 12 34 56');

    const sent = ollama.chats.length;
    await t.http.delete(URL_PATH).set(superAdmin.auth).expect(200);
    expect(await ask('Hello again')).toMatchObject({ provider: 'fake' });
    expect(ollama.chats).toHaveLength(sent);
  });

  it('refuses unknown and unavailable providers, and records switches in the audit trail', async () => {
    await t.http.put(URL_PATH).set(superAdmin.auth).send({ provider: 'nobody' }).expect(400);
    await t.http.put(URL_PATH).set(superAdmin.auth).send({ provider: 'openai' }).expect(409);
    await t.http.put(URL_PATH).set(superAdmin.auth).send({ provider: 'gemini' }).expect(409);
    await t.app.get(AuditService).flush();
    const { body } = await t.http.get('/api/v1/admin/audit-logs?action=ai_model.changed').set(superAdmin.auth).expect(200);
    expect(body.items).toContainEqual(
      expect.objectContaining({ actorId: superAdmin.user.id, outcome: 'success', meta: { provider: 'ollama' } }),
    );
  });
});
