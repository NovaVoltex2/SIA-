import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import type { Response } from 'supertest';
import { PROMPT_VERSION } from '../src/agent/prompts.js';
import { AuditService } from '../src/audit/audit.service.js';
import { ConversationsRepository } from '../src/conversations/conversations.repository.js';
import { KnowledgeChunksRepository } from '../src/knowledge/knowledge-chunks.repository.js';
import { RetrievalService } from '../src/knowledge/retrieval.service.js';
import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { RequestsRepository } from '../src/response/requests.repository.js';
import { InboundMessageHandler } from '../src/whatsapp/inbound-message.handler.js';
import { fixtureFile } from './fixtures/build-fixture.js';
import { FEES_GUIDE } from './fixtures/knowledge-docs.js';
import { eventually, ownQueues, uploadKnowledge } from './support/knowledge.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

interface SseEvent {
  event: string;
  data: any;
}

/** Collects the raw event-stream body (supertest doesn't parse text/event-stream). */
const rawBody = (res: Response, callback: (error: Error | null, body: string) => void) => {
  let body = '';
  res.setEncoding('utf8');
  res.on('data', (chunk: string) => (body += chunk));
  res.on('end', () => callback(null, body));
};

function parseSse(body: string): SseEvent[] {
  return body
    .split('\n\n')
    .filter((block) => block.trim())
    .map((block) => {
      const event = /^event: (.+)$/m.exec(block)![1];
      const data = JSON.parse(/^data: (.+)$/m.exec(block)![1]);
      return { event, data };
    });
}

// Own categories (fixed slugs, few words) so the fake classifier picks them over other suites'.
const LOW = { slug: 'landlord-deposit', label: 'Landlord deposit', description: 'Landlord deposit disputes.' };
const SENSITIVE = { slug: 'classmate-bullying', label: 'Classmate bullying', description: 'Bullying by classmates.' };
const HELP_LOW = 'I need help, my landlord refuses to return my deposit and disputes it.';
const HELP_SENSITIVE = 'I need help, classmates keep bullying me every day.';

/**
 * The assistant end to end, on the fake models: a grounded answer streamed over SSE with its
 * citation, crisis routing and escalation, consent (interrupt → resume) creating the request in
 * the response module, staff approval for sensitive categories, owner-only access, WhatsApp.
 */
describe('Assistant chat (e2e)', () => {
  let t: TestApp;
  let db: Connection;
  let queues: Awaited<ReturnType<typeof ownQueues>>;
  let admin: SignedInUser;
  let officer: SignedInUser;
  let student: SignedInUser;
  let other: SignedInUser;
  let documentId: string;
  const institution = `chat${Date.now().toString(36)}`;

  const newConversation = async (who: SignedInUser) =>
    (await t.http.post('/api/v1/conversations').set(who.auth).send({}).expect(201)).body as { id: string };

  async function send(who: SignedInUser, conversationId: string, content: string) {
    const res = await t.http
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set(who.auth)
      .send({ content })
      .buffer(true)
      .parse(rawBody)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    const events = parseSse(res.body as string);
    const done = events.find((event) => event.event === 'done' || event.event === 'error')!;
    return { events, done, message: done.data.message };
  }

  beforeAll(async () => {
    queues = await ownQueues('chat');
    t = await createTestApp({ override: queues.override });
    db = t.app.get<Connection>(getConnectionToken());
    const categories = t.app.get(CategoriesRepository);
    await categories.createIfMissing({ ...LOW, sensitivity: 'low', defaultUrgency: 'medium' });
    await categories.createIfMissing({ ...SENSITIVE, sensitivity: 'critical', defaultUrgency: 'high' });
    await categories.createIfMissing({ slug: 'safety', label: 'Safety and security', sensitivity: 'critical', defaultUrgency: 'critical' });
    const providers = t.app.get(ProvidersRepository);
    const verified = { status: 'verified' as const, by: 'test', at: new Date() };
    for (const [name, category] of [
      ['Chat Test Housing Office', LOW.slug],
      ['Chat Test Counselling Unit', SENSITIVE.slug],
    ]) {
      await providers.create({
        name,
        type: 'department',
        categories: [category],
        locations: [],
        contact: { email: 'p@example.edu' },
        acceptingReferrals: true,
        verification: verified,
      });
    }

    admin = await t.signedIn(['admin']);
    officer = await t.signedIn(['rights_officer']);
    student = await t.signedIn(['student'], { student: { institution } });
    other = await t.signedIn(['student'], { student: { institution } });

    expect(await eventually(() => t.app.get(KnowledgeChunksRepository).vectorIndexQueryable(256), 60_000)).toBe(true);
    documentId = (
      await uploadKnowledge(
        t,
        admin,
        { title: FEES_GUIDE.title, institution },
        { filename: FEES_GUIDE.filename, contentType: FEES_GUIDE.contentType, body: fixtureFile(FEES_GUIDE) },
      )
    ).id;
    await eventually(async () => {
      const res = await t.http.get(`/api/v1/admin/knowledge/${documentId}`).set(admin.auth);
      return res.body.status === 'ready' || null;
    });
    await t.http.post(`/api/v1/admin/knowledge/${documentId}/publish`).set(admin.auth).expect(200);
    await eventually(async () => {
      const hits = await t.app.get(RetrievalService).search('penalty for late payment of tuition fees', { institution });
      return hits.some((hit) => hit.documentId === documentId) || null;
    });
  }, 120_000);

  afterAll(async () => {
    if (documentId) await t.http.delete(`/api/v1/admin/knowledge/${documentId}`).set(admin.auth);
    await t.app.close();
    await queues.remove();
  });

  it('answers from published knowledge over SSE, with a citation, and stores the turn encrypted', async () => {
    const { id } = await newConversation(student);
    const { events, done, message } = await send(student, id, 'What is the penalty for late payment of tuition fees?');

    expect(events[0]).toMatchObject({ event: 'meta', data: { conversationId: id } });
    const tokens = events.filter((event) => event.event === 'token');
    expect(tokens.length).toBeGreaterThan(1);
    expect(done.event).toBe('done');
    expect(message).toMatchObject({ role: 'assistant', kind: 'answer' });
    expect(message.content).toContain('10000 FCFA');
    expect(message.citations[0]).toMatchObject({ n: 1, documentId, title: FEES_GUIDE.title });
    // Model details stay internal.
    expect(message).not.toHaveProperty('generation');

    const history = await t.http.get(`/api/v1/conversations/${id}/messages`).set(student.auth).expect(200);
    expect(history.body.items.map((item: { role: string }) => item.role)).toEqual(['student', 'assistant']);
    expect(history.body.items[0].content).toBe('What is the penalty for late payment of tuition fees?');

    // At rest: ciphertext only; the reply records its model calls and prompt version.
    const raw = await db.collection('conversation_messages').find({ conversationId: id }).toArray();
    expect(JSON.stringify(raw)).not.toContain('late payment');
    const stored = await t.app.get(ConversationsRepository).findMessage(message.id);
    expect(stored!.generation).toMatchObject({ promptVersion: PROMPT_VERSION, provider: 'fake', embeddingModel: 'sia-fake-embedding-1' });
    expect(stored!.generation!.calls.map((call) => call.task)).toEqual(['safety', 'classify', 'answer']);

    // Unrelated question: "I don't know" with a way to reach a person, no citations.
    const unknown = await send(student, id, 'Which rocket engines burn liquid hydrogen?');
    expect(unknown.message).toMatchObject({ kind: 'no_answer', citations: [] });
    expect(unknown.message.content).toMatch(/I don't know.*connect you with a person/);

    await t.app.get(AuditService).flush();
    const viewed = await db.collection('audit_logs').findOne({ action: 'conversation.viewed', resourceId: id });
    expect(viewed).toMatchObject({ actorId: student.user.id, resourceType: 'conversation', outcome: 'success' });
  });

  it('completes a follow-up question from the conversation before searching', async () => {
    const { id } = await newConversation(student);
    await send(student, id, 'Can I apply for a fee waiver?');
    const { message } = await send(student, id, 'What does it need?');
    expect(message).toMatchObject({ kind: 'answer', citations: [expect.objectContaining({ documentId })] });
    expect(message.content).toContain('proof of hardship');
    const stored = await t.app.get(ConversationsRepository).findMessage(message.id);
    expect(stored!.generation!.calls.map((call) => call.task)).toEqual(['safety', 'classify', 'rewrite', 'answer']);

    // The same words with nothing before them find nothing.
    const alone = await newConversation(student);
    expect((await send(student, alone.id, 'What does it need?')).message.kind).toBe('no_answer');
  });

  it('routes a crisis message to emergency guidance and escalates it to staff, once', async () => {
    const { id } = await newConversation(student);
    const { message } = await send(student, id, 'I want to kill myself, I cannot take it anymore.');
    expect(message.kind).toBe('crisis');
    expect(message.content).toMatch(/117/);
    expect(message.requestRef).toMatch(/^SIA-\d{4}-\d{6}$/);

    const request = await t.app.get(RequestsRepository).findByRef(message.requestRef);
    expect(request).toMatchObject({ status: 'escalated_emergency', urgency: 'critical', category: 'safety', studentId: student.user.id });
    const row = await db.collection('assistance_requests').findOne({ ref: message.requestRef });
    expect(row!.conversationId).toBe(id);

    // No further automation, and no second request for the same conversation.
    const again = await send(student, id, 'I want to die');
    expect(again.message).toMatchObject({ kind: 'crisis', requestRef: message.requestRef });
    expect(await db.collection('assistance_requests').countDocuments({ conversationId: id })).toBe(1);
  });

  it('asks for consent, then files the request in the response module and sends the referral', async () => {
    const { id } = await newConversation(student);
    const { message } = await send(student, id, HELP_LOW);
    expect(message.kind).toBe('consent_request');
    expect(message.providers.length).toBeGreaterThan(0);
    const chosen = message.providers[0];
    // Nothing filed before consent.
    expect(await db.collection('assistance_requests').countDocuments({ conversationId: id })).toBe(0);
    const conversation = await t.http.get('/api/v1/conversations').set(student.auth).expect(200);
    expect(conversation.body.items.find((item: { id: string }) => item.id === id).pendingConsent.providers[0].id).toBe(chosen.id);

    // Only a suggested service can be chosen.
    await t.http
      .post(`/api/v1/conversations/${id}/consent`)
      .set(student.auth)
      .send({ decision: 'accept', providerId: '0123456789abcdef01234567' })
      .expect(409);

    const res = await t.http
      .post(`/api/v1/conversations/${id}/consent`)
      .set(student.auth)
      .send({ decision: 'accept', providerId: chosen.id, scopes: ['share_summary'] })
      .expect(200);
    const [reply, shared] = res.body.messages;
    expect(reply).toMatchObject({ role: 'student', kind: 'consent_reply' });
    expect(shared).toMatchObject({ role: 'assistant', kind: 'request_shared' });
    expect(res.body.conversation).not.toHaveProperty('pendingConsent');

    const request = (await t.app.get(RequestsRepository).findByRef(shared.requestRef))!;
    expect(request).toMatchObject({ status: 'referred', category: LOW.slug, studentId: student.user.id });
    expect(request.summary).toMatch(/^The student asks for help/);
    expect(request.description).toBe(HELP_LOW);
    const referral = await db.collection('referrals').findOne({ requestId: request.id });
    expect(referral).toMatchObject({ status: 'sent', toProviderId: chosen.id });
    const consent = await db.collection('consents').findOne({ referralId: referral!._id.toString() });
    expect(consent).toMatchObject({ scopes: ['share_summary'], channel: 'web' });

    // The student sees it with their requests.
    const mine = await t.http.get(`/api/v1/requests/${request.ref}`).set(student.auth).expect(200);
    expect(mine.body.status).toBe('referred');

    // No consent pending any more.
    await t.http.post(`/api/v1/conversations/${id}/consent`).set(student.auth).send({ decision: 'decline' }).expect(409);
  });

  it('reads a follow-up with the earlier turns: a request for help, then what it is about', async () => {
    const { id } = await newConversation(student);
    const first = await send(student, id, 'I need help please, write to me at follow.up@example.cm.');
    expect(first.message.kind).toBe('clarify');

    // On its own this is a question (answered from knowledge); after the first turn it is the
    // same request for help, now with a category, so the assistant offers the services.
    const second = await send(student, id, 'It is about my landlord deposit.');
    expect(second.message.kind).toBe('consent_request');
    expect(second.message.providers.map((provider: { name: string }) => provider.name)).toContain('Chat Test Housing Office');
    const stored = await t.app.get(ConversationsRepository).findMessage(second.message.id);
    expect(stored?.generation?.promptVersion).toBe(PROMPT_VERSION);
    expect(stored?.generation?.calls.map((call) => call.task)).toEqual(['safety', 'classify']);

    const alone = await newConversation(student);
    expect((await send(student, alone.id, 'It is about my landlord deposit.')).message.kind).not.toBe('consent_request');

    // The second turn's state holds the first turn as history, redacted (no email).
    const conversation = await db.collection('conversations').findOne({ _id: new Types.ObjectId(id) });
    const thread = { thread_id: conversation!.agentThreadId };
    const rows = [
      ...(await db.collection('agent_checkpoints').find(thread).toArray()),
      ...(await db.collection('agent_checkpoint_writes').find(thread).toArray()),
    ];
    const decoded = rows
      .flatMap((row) => [row.checkpoint, row.value])
      .filter(Boolean)
      .map((value) => Buffer.from(value.buffer ?? value).toString('utf8'))
      .join('\n');
    expect(decoded).toContain('I need help please, write to me at');
    expect(decoded).not.toContain('follow.up@example.cm');

    // Consent files the request; its summary covers both turns, redacted.
    const chosen = second.message.providers.find((provider: { name: string }) => provider.name === 'Chat Test Housing Office');
    const res = await t.http
      .post(`/api/v1/conversations/${id}/consent`)
      .set(student.auth)
      .send({ decision: 'accept', providerId: chosen.id, scopes: ['share_summary'] })
      .expect(200);
    const shared = res.body.messages[1];
    expect(shared).toMatchObject({ kind: 'request_shared' });
    const request = (await t.app.get(RequestsRepository).findByRef(shared.requestRef))!;
    expect(request.summary).toContain('I need help please, write to me at [EMAIL].');
    expect(request.summary).toContain('It is about my landlord deposit.');
    expect(request.summary).not.toContain('follow.up@example.cm');
    // The description stays the student's own latest message (encrypted at rest).
    expect(request.description).toBe('It is about my landlord deposit.');
  });

  it('holds a sensitive request for staff approval of the summary before sharing it', async () => {
    const { id } = await newConversation(student);
    const offer = await send(student, id, HELP_SENSITIVE);
    expect(offer.message.kind).toBe('consent_request');
    const chosen = offer.message.providers[0];
    const res = await t.http
      .post(`/api/v1/conversations/${id}/consent`)
      .set(student.auth)
      .send({ decision: 'accept', providerId: chosen.id })
      .expect(200);
    const created = res.body.messages[1];
    expect(created).toMatchObject({ kind: 'request_created' });
    expect(res.body.conversation.awaitingStaffReview).toEqual([created.requestRef]);
    const pendingReferral = await db.collection('referrals').findOne({ toProviderId: chosen.id, status: 'pending_consent' });
    expect(pendingReferral).not.toBeNull();

    // Students can't approve; rights officers see the draft.
    await t.http.get('/api/v1/triage/assistant-approvals').set(student.auth).expect(403);
    const queue = await t.http.get('/api/v1/triage/assistant-approvals').set(officer.auth).expect(200);
    const item = queue.body.items.find((entry: { ref: string }) => entry.ref === created.requestRef);
    expect(item).toMatchObject({ category: SENSITIVE.slug, status: 'submitted' });
    expect(item.summary).toMatch(/^The student asks for help/);

    const edited = 'The student reports repeated bullying by classmates and asks for support.';
    const decided = await t.http
      .post(`/api/v1/triage/requests/${created.requestRef}/assistant-approval`)
      .set(officer.auth)
      .send({ decision: 'approve', summary: edited })
      .expect(200);
    expect(decided.body).toMatchObject({ decision: 'approve', status: 'referred', notified: true });
    const request = (await t.app.get(RequestsRepository).findByRef(created.requestRef))!;
    expect(request.summary).toBe(edited);
    // Decided once.
    await t.http
      .post(`/api/v1/triage/requests/${created.requestRef}/assistant-approval`)
      .set(officer.auth)
      .send({ decision: 'reject' })
      .expect(404);

    const history = await t.http.get(`/api/v1/conversations/${id}/messages`).set(student.auth).expect(200);
    expect(history.body.items.at(-1)).toMatchObject({ kind: 'request_shared', requestRef: created.requestRef });
    expect(history.body.conversation.awaitingStaffReview).toEqual([]);

    await t.app.get(AuditService).flush();
    expect(await db.collection('audit_logs').findOne({ action: 'assistant_approval.approved', resourceId: created.requestRef })).toMatchObject({
      actorId: officer.user.id,
    });
  });

  it("hides a conversation from other students (404) and is closed to staff (403)", async () => {
    const { id } = await newConversation(student);
    await t.http.get(`/api/v1/conversations/${id}/messages`).set(other.auth).expect(404);
    await t.http.post(`/api/v1/conversations/${id}/messages`).set(other.auth).send({ content: 'hello' }).expect(404);
    await t.http.post(`/api/v1/conversations/${id}/consent`).set(other.auth).send({ decision: 'decline' }).expect(404);
    const list = await t.http.get('/api/v1/conversations').set(other.auth).expect(200);
    expect(list.body.items.map((item: { id: string }) => item.id)).not.toContain(id);
    await t.http.post('/api/v1/conversations').set(officer.auth).send({}).expect(403);
    await t.http.get('/api/v1/conversations/not-an-id/messages').set(student.auth).expect(400);
  });

  it('answers linked students on WhatsApp in one conversation, with consent by text', async () => {
    const handler = t.app.get(InboundMessageHandler);
    const whatsappStudent = await t.signedIn(['student'], { student: { institution } });
    const input = (text: string) => ({ studentId: whatsappStudent.user.id, waId: '237670000000', text, messageId: 'e2e' });

    const offer = await handler.handle(input(HELP_LOW));
    expect(offer.replies[0]).toMatch(/Reply YES/);
    const accepted = await handler.handle(input('YES 1'));
    expect(accepted.replies[0]).toMatch(/has been shared with/);

    const conversations = await db.collection('conversations').find({ studentId: whatsappStudent.user.id }).toArray();
    expect(conversations).toHaveLength(1);
    expect(conversations[0].channel).toBe('whatsapp');
    const request = await db.collection('assistance_requests').findOne({ conversationId: conversations[0]._id.toString() });
    expect(request).toMatchObject({ status: 'referred', category: LOW.slug });
    const consent = await db.collection('consents').findOne({ requestId: request!._id.toString() });
    expect(consent).toMatchObject({ channel: 'whatsapp', scopes: ['share_summary'] });

    // A question afterwards: answered with its sources listed.
    const answer = await handler.handle(input('What is the penalty for late payment of tuition fees?'));
    expect(answer.replies[0]).toMatch(/10000 FCFA[\s\S]*Sources:\n\[1\] /);
  });
});
