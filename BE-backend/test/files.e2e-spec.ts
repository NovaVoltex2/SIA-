import { getConnectionToken } from '@nestjs/mongoose';
import { Storage } from '@nestjs/storage';
import { Types, type Connection } from 'mongoose';
import { AttachmentsRepository } from '../src/files/attachments.repository.js';
import { DOCUMENTS_DISK } from '../src/files/documents.disk.js';
import { PendingUploadsCleanup } from '../src/files/pending-uploads.cleanup.js';
import { AuditService } from '../src/audit/audit.service.js';
import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer\n%%EOF\n', 'latin1');
const FILENAME = 'Bail signé – appartement.pdf';

interface UploadUrlResponse {
  attachment: { id: string; status: string; filename: string };
  upload: { url: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string };
}

/**
 * Attachments end to end against RustFS: presigned PUT from "the browser" (fetch), confirm,
 * presigned GET, and who may see what. Objects live under unique keys in the shared test bucket
 * and are deleted at the end.
 */
describe('Files: request attachments (e2e)', () => {
  let t: TestApp;
  let admin: SignedInUser;
  let officer: SignedInUser;
  let staffA: SignedInUser;
  let staffB: SignedInUser;
  let providerA: string;
  let providerB: string;
  const keys = new Set<string>();

  const disk = () => t.app.get(Storage).disk(DOCUMENTS_DISK);
  const repo = () => t.app.get(AttachmentsRepository);

  beforeAll(async () => {
    t = await createTestApp();
    await t.app
      .get(CategoriesRepository)
      .createIfMissing({ slug: 'housing', label: 'Housing', sensitivity: 'low', defaultUrgency: 'medium' });
    const providers = t.app.get(ProvidersRepository);
    const make = (name: string) =>
      providers.create({
        name,
        type: 'legal',
        categories: ['housing'],
        locations: [],
        contact: { email: 'p@example.edu' },
        acceptingReferrals: true,
        verification: { status: 'verified', by: 'test', at: new Date() },
      });
    providerA = (await make('Files Test Legal Clinic')).id;
    providerB = (await make('Files Test Housing Office')).id;
    admin = await t.signedIn(['admin']);
    officer = await t.signedIn(['rights_officer']);
    staffA = await t.signedIn(['provider'], { providerId: providerA });
    staffB = await t.signedIn(['provider'], { providerId: providerB });
  });

  afterAll(async () => {
    if (keys.size) await disk().delete([...keys]);
    await t.app.close();
  });

  async function submit(student: SignedInUser, extra: Record<string, unknown> = {}) {
    const res = await t.http
      .post('/api/v1/requests')
      .set(student.auth)
      .send({ category: 'housing', title: 'Deposit not returned', description: 'Landlord keeps my deposit.', ...extra })
      .expect(201);
    return res.body.ref as string;
  }

  async function uploadUrl(student: SignedInUser, ref: string, body: Record<string, unknown> = {}) {
    const res = await t.http
      .post(`/api/v1/requests/${ref}/attachments/upload-url`)
      .set(student.auth)
      .send({ filename: FILENAME, contentType: 'application/pdf', size: PDF.length, ...body })
      .expect(201);
    const created = res.body as UploadUrlResponse;
    const stored = await repo().findById(created.attachment.id);
    keys.add(stored!.objectKey);
    return { ...created, objectKey: stored!.objectKey };
  }

  /** As a browser would: PUT with the returned headers (the HTTP client sets Content-Length). */
  function put(upload: UploadUrlResponse['upload'], body: Buffer, override: Record<string, string> = {}) {
    const headers = Object.fromEntries(
      Object.entries({ ...upload.headers, ...override }).filter(([name]) => name.toLowerCase() !== 'content-length'),
    );
    return fetch(upload.url, { method: 'PUT', headers, body: new Uint8Array(body) });
  }

  /** Upload-url, PUT and confirm: a ready attachment. */
  async function attach(student: SignedInUser, ref: string) {
    const created = await uploadUrl(student, ref);
    expect((await put(created.upload, PDF)).status).toBe(200);
    await t.http
      .post(`/api/v1/requests/${ref}/attachments/${created.attachment.id}/confirm`)
      .set(student.auth)
      .expect(200);
    return created.attachment.id;
  }

  async function referWithConsent(student: SignedInUser, ref: string, providerId: string, scopes: string[]) {
    const proposed = await t.http
      .post(`/api/v1/triage/requests/${ref}/referrals`)
      .set(admin.auth)
      .send({ providerId })
      .expect(200);
    const referralId = proposed.body.referrals.at(-1).id as string;
    await t.http
      .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
      .set(student.auth)
      .send({ scopes })
      .expect(200);
    return referralId;
  }

  describe('upload and download', () => {
    it('uploads through a presigned PUT, confirms, lists and downloads through a presigned GET', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const created = await uploadUrl(student, ref);
      expect(created.attachment).toMatchObject({ status: 'pending', filename: FILENAME });
      expect(created.upload).toMatchObject({ method: 'PUT', headers: { 'content-type': 'application/pdf' } });
      // The key is the server's: under the request, never the client's file name.
      expect(created.objectKey).toMatch(new RegExp(`^requests/${ref}/[0-9a-f-]{36}$`));

      expect((await put(created.upload, PDF)).status).toBe(200);
      const confirmed = await t.http
        .post(`/api/v1/requests/${ref}/attachments/${created.attachment.id}/confirm`)
        .set(student.auth)
        .expect(200);
      expect(confirmed.body).toMatchObject({ status: 'ready', size: PDF.length, contentType: 'application/pdf' });
      // Confirming twice is harmless.
      await t.http
        .post(`/api/v1/requests/${ref}/attachments/${created.attachment.id}/confirm`)
        .set(student.auth)
        .expect(200);

      const list = await t.http.get(`/api/v1/requests/${ref}/attachments`).set(student.auth).expect(200);
      expect(list.body).toEqual([expect.objectContaining({ id: created.attachment.id, status: 'ready' })]);
      expect(JSON.stringify(list.body)).not.toContain(created.objectKey);

      const link = await t.http
        .get(`/api/v1/requests/${ref}/attachments/${created.attachment.id}/download-url`)
        .set(student.auth)
        .expect(200);
      expect(new Date(link.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
      const download = await fetch(link.body.url);
      expect(download.status).toBe(200);
      expect(Buffer.from(await download.arrayBuffer()).equals(PDF)).toBe(true);
      expect(download.headers.get('content-disposition')).toMatch(/^attachment;/);
    });

    it('stores the file name encrypted', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const id = await attach(student, ref);
      const raw = await t.app
        .get<Connection>(getConnectionToken())
        .collection('attachments')
        .findOne({ objectKey: (await repo().findById(id))!.objectKey });
      expect(raw?.filenameEnc).toMatch(/^v1:/);
      expect(JSON.stringify(raw)).not.toContain('appartement');
    });

    it('answers 409 to a confirm before the upload, and leaves the attachment pending', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const { attachment } = await uploadUrl(student, ref);
      await t.http
        .post(`/api/v1/requests/${ref}/attachments/${attachment.id}/confirm`)
        .set(student.auth)
        .expect(409);
      expect((await repo().findById(attachment.id))?.status).toBe('pending');
    });
  });

  describe('validation', () => {
    it('refuses types outside the allow-list and files over the limit before signing (400)', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const url = `/api/v1/requests/${ref}/attachments/upload-url`;
      await t.http.post(url).set(student.auth).send({ filename: 'x.html', contentType: 'text/html', size: 10 }).expect(400);
      await t.http
        .post(url)
        .set(student.auth)
        .send({ filename: 'big.pdf', contentType: 'application/pdf', size: 10 * 1024 * 1024 + 1 })
        .expect(400);
    });

    it('has S3 refuse a PUT with another type or size than was signed', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const { upload } = await uploadUrl(student, ref);
      expect((await put(upload, PDF, { 'content-type': 'text/html' })).status).toBe(403);
      expect((await put(upload, Buffer.concat([PDF, Buffer.from('more')]))).status).toBeGreaterThanOrEqual(400);
    });

    it('rejects at confirm an object whose content or size does not match, and deletes it (422)', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);

      // Content: same size and type header, but HTML (as if the signed PUT were bypassed).
      const disguised = await uploadUrl(student, ref);
      const html = Buffer.from('<html><script>alert(1)</script>'.padEnd(PDF.length, ' '), 'latin1');
      await disk().put(disguised.objectKey, html, { contentType: 'application/pdf' });
      const res = await t.http
        .post(`/api/v1/requests/${ref}/attachments/${disguised.attachment.id}/confirm`)
        .set(student.auth)
        .expect(422);
      expect(res.body.message).toMatch(/content does not match/);
      expect(await disk().exists(disguised.objectKey)).toBe(false);

      // Size: a different object than declared.
      const resized = await uploadUrl(student, ref);
      await disk().put(resized.objectKey, Buffer.concat([PDF, PDF]), { contentType: 'application/pdf' });
      const sized = await t.http
        .post(`/api/v1/requests/${ref}/attachments/${resized.attachment.id}/confirm`)
        .set(student.auth)
        .expect(422);
      expect(sized.body.message).toMatch(/size does not match/);
      expect(await disk().exists(resized.objectKey)).toBe(false);

      // Type: the stored object's type differs from the declared one.
      const retyped = await uploadUrl(student, ref);
      await disk().put(retyped.objectKey, PDF, { contentType: 'text/plain' });
      await t.http
        .post(`/api/v1/requests/${ref}/attachments/${retyped.attachment.id}/confirm`)
        .set(student.auth)
        .expect(422);

      const list = await t.http.get(`/api/v1/requests/${ref}/attachments`).set(student.auth).expect(200);
      expect(list.body.map((a: { status: string }) => a.status)).toEqual(['rejected', 'rejected', 'rejected']);
      // A rejected attachment can't be confirmed again or downloaded.
      await t.http
        .post(`/api/v1/requests/${ref}/attachments/${disguised.attachment.id}/confirm`)
        .set(student.auth)
        .expect(409);
      await t.http
        .get(`/api/v1/requests/${ref}/attachments/${disguised.attachment.id}/download-url`)
        .set(student.auth)
        .expect(404);
    });
  });

  describe('who sees what', () => {
    it("keeps a student's attachments from other students (404) and staff routes from students (403)", async () => {
      const owner = await t.signedIn(['student']);
      const other = await t.signedIn(['student']);
      const ref = await submit(owner);
      const id = await attach(owner, ref);
      const base = `/api/v1/requests/${ref}/attachments`;
      await t.http.get(base).set(other.auth).expect(404);
      await t.http.get(`${base}/${id}/download-url`).set(other.auth).expect(404);
      await t.http.post(`${base}/${id}/confirm`).set(other.auth).expect(404);
      await t.http.delete(`${base}/${id}`).set(other.auth).expect(404);
      await t.http
        .post(`${base}/upload-url`)
        .set(other.auth)
        .send({ filename: 'x.pdf', contentType: 'application/pdf', size: 10 })
        .expect(404);
      await t.http.get(`/api/v1/portal/requests/${ref}/attachments`).set(owner.auth).expect(403);
      await t.http.get(`/api/v1/triage/requests/${ref}/attachments`).set(owner.auth).expect(403);
      await t.http.get(base).set(staffA.auth).expect(403);
    });

    it('shows documents to the provider only with share_documents consent', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const id = await attach(student, ref);
      const portal = `/api/v1/portal/requests/${ref}/attachments`;

      // Before any referral, and with a summary-only consent: nothing.
      await t.http.get(portal).set(staffA.auth).expect(404);
      await referWithConsent(student, ref, providerA, ['share_summary']);
      await t.http.get(portal).set(staffA.auth).expect(404);
      await t.http.get(`${portal}/${id}/download-url`).set(staffA.auth).expect(404);

      // Another request referred with share_documents: visible, and downloadable.
      const shared = await submit(student);
      const sharedId = await attach(student, shared);
      await referWithConsent(student, shared, providerA, ['share_summary', 'share_documents']);
      const sharedPortal = `/api/v1/portal/requests/${shared}/attachments`;
      const list = await t.http.get(sharedPortal).set(staffA.auth).expect(200);
      expect(list.body).toEqual([expect.objectContaining({ id: sharedId, filename: FILENAME })]);
      expect(list.body[0]).not.toHaveProperty('status');
      const link = await t.http.get(`${sharedPortal}/${sharedId}/download-url`).set(staffA.auth).expect(200);
      const download = await fetch(link.body.url);
      expect(Buffer.from(await download.arrayBuffer()).equals(PDF)).toBe(true);

      // Another provider never sees it.
      await t.http.get(sharedPortal).set(staffB.auth).expect(404);
      await t.http.get(`${sharedPortal}/${sharedId}/download-url`).set(staffB.auth).expect(404);
    });

    it('loses provider access when the consent is revoked', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      await attach(student, ref);
      await referWithConsent(student, ref, providerA, ['share_summary', 'share_documents']);
      await t.http.get(`/api/v1/portal/requests/${ref}/attachments`).set(staffA.auth).expect(200);
      const detail = await t.http.get(`/api/v1/requests/${ref}`).set(student.auth).expect(200);
      const consentId = detail.body.referrals.at(-1).consent.id as string;
      await t.http.post(`/api/v1/requests/${ref}/consents/${consentId}/revoke`).set(student.auth).expect(200);
      await t.http.get(`/api/v1/portal/requests/${ref}/attachments`).set(staffA.auth).expect(404);
    });

    it('lets admins and rights officers list and download ready files only', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const id = await attach(student, ref);
      const pending = await uploadUrl(student, ref);
      for (const staff of [admin, officer]) {
        const list = await t.http.get(`/api/v1/triage/requests/${ref}/attachments`).set(staff.auth).expect(200);
        expect(list.body.map((a: { id: string }) => a.id)).toEqual([id]);
        await t.http.get(`/api/v1/triage/requests/${ref}/attachments/${id}/download-url`).set(staff.auth).expect(200);
        await t.http
          .get(`/api/v1/triage/requests/${ref}/attachments/${pending.attachment.id}/download-url`)
          .set(staff.auth)
          .expect(404);
      }
      await t.http.get('/api/v1/triage/requests/SIA-1999-000001/attachments').set(admin.auth).expect(404);
    });
  });

  describe('deleting and limits', () => {
    it('deletes an attachment and its file while the request is open, then refuses changes once finished', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const id = await attach(student, ref);
      const { objectKey } = (await repo().findById(id))!;
      await t.http.delete(`/api/v1/requests/${ref}/attachments/${id}`).set(student.auth).expect(204);
      expect(await disk().exists(objectKey)).toBe(false);
      const list = await t.http.get(`/api/v1/requests/${ref}/attachments`).set(student.auth).expect(200);
      expect(list.body).toEqual([]);
      await t.http.delete(`/api/v1/requests/${ref}/attachments/${id}`).set(student.auth).expect(404);

      const kept = await attach(student, ref);
      await t.http.post(`/api/v1/requests/${ref}/withdraw`).set(student.auth).send({}).expect(200);
      await t.http.delete(`/api/v1/requests/${ref}/attachments/${kept}`).set(student.auth).expect(409);
      await t.http
        .post(`/api/v1/requests/${ref}/attachments/upload-url`)
        .set(student.auth)
        .send({ filename: 'x.pdf', contentType: 'application/pdf', size: 10 })
        .expect(409);
      // Still readable by its student.
      await t.http.get(`/api/v1/requests/${ref}/attachments/${kept}/download-url`).set(student.auth).expect(200);
    });

    it('caps the number of attachments per request (409)', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      for (let i = 0; i < 10; i++) await uploadUrl(student, ref);
      await t.http
        .post(`/api/v1/requests/${ref}/attachments/upload-url`)
        .set(student.auth)
        .send({ filename: 'eleventh.pdf', contentType: 'application/pdf', size: 10 })
        .expect(409);
    });
  });

  describe('expiring uploads never confirmed', () => {
    const db = () => t.app.get<Connection>(getConnectionToken());
    /** Moves the attachment's creation past FILES_PENDING_TTL_HOURS (24 h by default). */
    async function age(id: string) {
      await db()
        .collection('attachments')
        .updateOne({ _id: new Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - 48 * 3600_000) } });
    }

    /** Runs the job's work until this attachment has been handled (other stale rows may come first). */
    async function cleanUntil(id: string) {
      for (let i = 0; i < 10; i++) {
        await t.app.get(PendingUploadsCleanup).run();
        const row = await db()
          .collection('attachments')
          .findOne({ objectKey: (await repo().findById(id))!.objectKey });
        if (row?.objectPurgedAt) return;
      }
      throw new Error('cleanup never reached the attachment');
    }

    it('deletes the object, marks the row expired and refuses a late confirm; confirmed ones stay', async () => {
      const student = await t.signedIn(['student']);
      const ref = await submit(student);
      const stale = await uploadUrl(student, ref);
      expect((await put(stale.upload, PDF)).status).toBe(200);
      const never = await uploadUrl(student, ref); // URL issued, nothing uploaded
      const confirmedId = await attach(student, ref);
      const confirmed = (await repo().findById(confirmedId))!;
      await age(stale.attachment.id);
      await age(never.attachment.id);
      await age(confirmedId);

      await cleanUntil(stale.attachment.id);
      await cleanUntil(never.attachment.id);

      expect(await disk().exists(stale.objectKey)).toBe(false);
      const expired = await repo().findById(stale.attachment.id);
      expect(expired).toMatchObject({ status: 'expired', expiredAt: expect.any(Date) });
      expect((await repo().findById(never.attachment.id))?.status).toBe('expired');
      await t.http
        .post(`/api/v1/requests/${ref}/attachments/${stale.attachment.id}/confirm`)
        .set(student.auth)
        .expect(409);
      expect((await repo().findById(stale.attachment.id))?.status).toBe('expired');

      // The confirmed attachment is untouched, object included.
      expect((await repo().findById(confirmedId))?.status).toBe('ready');
      expect(await disk().exists(confirmed.objectKey)).toBe(true);
      // Expired uploads leave the student's list.
      const list = await t.http.get(`/api/v1/requests/${ref}/attachments`).set(student.auth).expect(200);
      expect(list.body.map((item: { id: string }) => item.id)).toEqual([confirmedId]);

      await t.app.get(AuditService).flush();
      const entry = await db()
        .collection('audit_logs')
        .findOne({ action: 'attachment.expired', resourceId: stale.attachment.id });
      expect(entry).toMatchObject({ actorId: 'system', caseRef: ref, outcome: 'success' });
    });
  });
});
