import { FileEvents } from '../files/files.types.js';
import { attachmentEntry } from './audit-events.listener.js';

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
