import { FileEvents } from '../files/files.types.js';
import { attachmentEntry, whatsappEntry } from './audit-events.listener.js';

describe('attachmentEntry', () => {
  const payload = { attachmentId: 'a1', requestId: 'r1', ref: 'SIA-2026-000001', actorId: 'u1' };

  it('records a download against the attachment and its case', () => {
    expect(attachmentEntry(FileEvents.attachmentDownloaded, payload)).toEqual({
      action: 'attachment.downloaded',
      outcome: 'success',
      actorId: 'u1',
      resourceType: 'attachment',
      resourceId: 'a1',
      caseRef: 'SIA-2026-000001',
    });
  });

  it('marks a rejected upload as a failure', () => {
    expect(attachmentEntry(FileEvents.attachmentRejected, payload).outcome).toBe('failure');
  });
});

describe('whatsappEntry', () => {
  it('records messages by record id only, with the gateway as actor', () => {
    expect(whatsappEntry('whatsapp.message_sent', { messageId: 'm1', studentId: 's1', kind: 'reply' })).toEqual({
      action: 'whatsapp.message_sent',
      outcome: 'success',
      actorId: 'system',
      actorRoles: [],
      resourceType: 'whatsapp_message',
      resourceId: 'm1',
      meta: { studentId: 's1', kind: 'reply' },
    });
    expect(whatsappEntry('whatsapp.send_failed', { messageId: 'm2' }).outcome).toBe('failure');
  });

  it('credits a link to the student and records failures with a reason only', () => {
    expect(whatsappEntry('whatsapp.number_linked', { userId: 'u1' })).toMatchObject({
      actorId: 'u1',
      resourceType: 'user',
      resourceId: 'u1',
    });
    expect(whatsappEntry('whatsapp.link_failed', { reason: 'invalid_code' })).toMatchObject({
      outcome: 'failure',
      meta: { reason: 'invalid_code' },
    });
  });
});
