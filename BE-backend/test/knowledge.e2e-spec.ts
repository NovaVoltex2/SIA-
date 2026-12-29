import { getConnectionToken } from '@nestjs/mongoose';
import { Storage } from '@nestjs/storage';
import type { Connection } from 'mongoose';
import { AuditService } from '../src/audit/audit.service.js';
import { AuditLogsRepository } from '../src/audit/audit-logs.repository.js';
import { DOCUMENTS_DISK } from '../src/files/documents.disk.js';
import { KnowledgeDocumentsRepository } from '../src/knowledge/knowledge-documents.repository.js';
import { KnowledgeChunksRepository } from '../src/knowledge/knowledge-chunks.repository.js';
import { RetrievalService } from '../src/knowledge/retrieval.service.js';
import { fixtureFile } from './fixtures/build-fixture.js';
import { COUNSELLING_LEAFLET, FEES_GUIDE } from './fixtures/knowledge-docs.js';
import { eventually, ownQueues, putUpload, uploadKnowledge } from './support/knowledge.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

/**
 * The knowledge base end to end: upload to RustFS through presigned URLs, ingestion as a
 * `knowledge.ingest` job on this suite's own SQS queue (consumed by the app, as the worker
 * would), Atlas Vector Search on Atlas Local, publish/unpublish and grounded answers.
 * Each run uses its own institution code, so earlier runs' chunks don't interfere.
 */
describe('Knowledge base (e2e)', () => {
  let t: TestApp;
  let admin: SignedInUser;
  let queues: Awaited<ReturnType<typeof ownQueues>>;
  const institution = `e2e${Date.now().toString(36)}`;
  const created: string[] = [];

  const doc = (id: string) => t.http.get(`/api/v1/admin/knowledge/${id}`).set(admin.auth);
  const ready = (id: string) =>
    eventually(async () => {
      const res = await doc(id);
      return ['ready', 'failed'].includes(res.body.status) ? res.body : null;
    });
  const retrieval = () => t.app.get(RetrievalService);
  const searchDocIds = async (query: string) =>
    (await retrieval().search(query, { institution })).map((hit) => hit.documentId);

  beforeAll(async () => {
    queues = await ownQueues('knowledge');
    t = await createTestApp({ override: queues.override });
    admin = await t.signedIn(['admin']);
    // The index is created at startup and builds in the background.
    expect(await eventually(() => t.app.get(KnowledgeChunksRepository).vectorIndexQueryable(256), 60_000)).toBe(true);
  }, 90_000);

  afterAll(async () => {
    for (const id of created) await t.http.delete(`/api/v1/admin/knowledge/${id}`).set(admin.auth);
    await t.app.close();
    await queues.remove();
  });

  it('ingests a published PDF and answers from it with a citation; unpublishing hides it', async () => {
    const { id } = await uploadKnowledge(
      t,
      admin,
      { title: FEES_GUIDE.title, institution },
      { filename: FEES_GUIDE.filename, contentType: FEES_GUIDE.contentType, body: fixtureFile(FEES_GUIDE) },
    );
    created.push(id);
    const ingested = await ready(id);
    expect(ingested).toMatchObject({ status: 'ready', version: 1, ingestedVersion: 1, published: false });
    expect(ingested.chunkCount).toBeGreaterThan(0);
    expect(ingested.embeddingModel).toBe('sia-fake-embedding-1');

    // Not published yet: retrieval doesn't see it, the admin preview does.
    expect(await searchDocIds('When must tuition fees be paid?')).not.toContain(id);
    // New chunks reach the search index a moment after they are written.
    const preview = await eventually(async () => {
      const res = await t.http
        .post('/api/v1/admin/knowledge/search')
        .set(admin.auth)
        .send({ query: 'When must tuition fees be paid?', institution, includeUnpublished: true })
        .expect(200);
      return res.body.hits.length ? res.body : null;
    });
    expect(preview.hits[0]).toMatchObject({ documentId: id, published: false, page: 1, relevant: true });
    expect(await searchDocIds('When must tuition fees be paid?')).not.toContain(id);

    await t.http.post(`/api/v1/admin/knowledge/${id}/publish`).set(admin.auth).expect(200);
    expect(await eventually(async () => (await searchDocIds('When must tuition fees be paid?')).includes(id))).toBe(true);

    const answer = await retrieval().answer('What is the penalty for late payment of tuition fees?', { institution });
    expect(answer.grounded).toBe(true);
    expect(answer.answer).toContain('10000 FCFA');
    expect(answer.citations[0]).toMatchObject({ n: 1, documentId: id, title: FEES_GUIDE.title });
    expect(answer.citations[0].page).toBeDefined();

    // Nothing relevant: an explicit "I don't know" with a way to reach a person.
    const unknown = await retrieval().answer('Which rocket engines use liquid hydrogen?', { institution });
    expect(unknown).toMatchObject({ grounded: false, citations: [] });
    expect(unknown.answer).toMatch(/I don't know.*connect you with a person/);

    await t.http.post(`/api/v1/admin/knowledge/${id}/unpublish`).set(admin.auth).expect(200);
    expect(await eventually(async () => !(await searchDocIds('When must tuition fees be paid?')).includes(id))).toBe(true);

    await t.app.get(AuditService).flush();
    const entries = await t.app.get(AuditLogsRepository).list({ resourceType: 'knowledge_document', resourceId: id, limit: 20 });
    expect(entries.items.map((entry: { action: string }) => entry.action)).toEqual(
      expect.arrayContaining(['knowledge.uploaded', 'knowledge.published', 'knowledge.unpublished']),
    );
  });

  it('ingests a DOCX with its headings, re-ingests and deletes it with its chunks and file', async () => {
    const { id } = await uploadKnowledge(
      t,
      admin,
      { title: COUNSELLING_LEAFLET.title, institution },
      { filename: COUNSELLING_LEAFLET.filename, contentType: COUNSELLING_LEAFLET.contentType, body: fixtureFile(COUNSELLING_LEAFLET) },
    );
    const ingested = await ready(id);
    expect(ingested.status).toBe('ready');
    await t.http.post(`/api/v1/admin/knowledge/${id}/publish`).set(admin.auth).expect(200);
    const hits = await eventually(async () => {
      const found = await retrieval().search('Are counselling sessions free?', { institution });
      return found.some((hit) => hit.documentId === id) ? found : null;
    });
    expect(hits!.find((hit) => hit.documentId === id)!.heading).toBe('Counselling sessions');

    await t.http.post(`/api/v1/admin/knowledge/${id}/reingest`).set(admin.auth).expect(200);
    expect((await ready(id)).status).toBe('ready');
    const chunks = t.app.get<Connection>(getConnectionToken()).collection('knowledge_chunks');
    expect(await chunks.countDocuments({ documentId: id })).toBe(ingested.chunkCount);

    const disk = t.app.get(Storage).disk(DOCUMENTS_DISK);
    const { objectKey } = (await t.app.get(KnowledgeDocumentsRepository).findById(id))!;
    expect(await disk.exists(objectKey)).toBe(true);
    await t.http.delete(`/api/v1/admin/knowledge/${id}`).set(admin.auth).expect(204);
    await doc(id).expect(404);
    expect(await chunks.countDocuments({ documentId: id })).toBe(0);
    expect(await disk.exists(objectKey)).toBe(false);
  });

  it('rejects a file whose content does not match, and refuses non-admins', async () => {
    const res = await t.http
      .post('/api/v1/admin/knowledge/upload-url')
      .set(admin.auth)
      .send({ title: 'Fake PDF', source: 'test', institution, language: 'en', filename: 'x.pdf', contentType: 'application/pdf', size: 11 })
      .expect(201);
    created.push(res.body.document.id);
    await putUpload(res.body.upload, Buffer.from('hello world'));
    await t.http.post(`/api/v1/admin/knowledge/${res.body.document.id}/confirm`).set(admin.auth).expect(422);
    expect((await doc(res.body.document.id)).body.status).toBe('pending');

    const student = await t.signedIn(['student']);
    await t.http.get('/api/v1/admin/knowledge').set(student.auth).expect(403);
    const officer = await t.signedIn(['rights_officer']);
    await t.http.post('/api/v1/admin/knowledge/search').set(officer.auth).send({ query: 'fees' }).expect(403);
    // Publishing needs a ready document.
    await t.http.post(`/api/v1/admin/knowledge/${res.body.document.id}/publish`).set(admin.auth).expect(409);
  });
});
