import { FileEvents } from '../files/files.types.js';
import { attachmentEntry, followUpEntry, whatsappEntry } from './audit-events.listener.js';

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

  it('credits an expired upload to the system, with no roles', () => {
    expect(attachmentEntry(FileEvents.attachmentExpired, { ...payload, actorId: 'system' })).toMatchObject({
      action: 'attachment.expired',
      outcome: 'success',
      actorId: 'system',
      actorRoles: [],
      resourceId: 'a1',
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

  it('credits an unlink to the student and records the session going and coming back', () => {
    expect(whatsappEntry('whatsapp.number_unlinked', { userId: 'u1' })).toMatchObject({
      actorId: 'u1',
      resourceType: 'user',
      resourceId: 'u1',
    });
    expect(whatsappEntry('whatsapp.session_lost', {})).toMatchObject({ outcome: 'failure', resourceType: 'whatsapp_session' });
    const restored = whatsappEntry('whatsapp.session_restored', {});
    expect(restored).toMatchObject({ actorId: 'system', resourceType: 'whatsapp_session' });
    expect(restored.outcome).toBeUndefined();
  });
});

describe('followUpEntry', () => {
  it('records automatic follow-ups against the follow-up and its case, credited to the system', () => {
    expect(
      followUpEntry('follow_up.executed', {
        followUpId: 'f1',
        requestId: 'r1',
        ref: 'SIA-2026-000001',
        referralId: 'x1',
        type: 'referral_sla',
        actorId: 'system',
        outcome: 'sent',
      }),
    ).toEqual({
      action: 'follow_up.executed',
      outcome: 'success',
      actorId: 'system',
      actorRoles: [],
      resourceType: 'follow_up',
      resourceId: 'f1',
      caseRef: 'SIA-2026-000001',
      meta: { type: 'referral_sla', referralId: 'x1', outcome: 'sent' },
    });
  });

  it('credits staff actions to the staff member and marks failures', () => {
    const base = { followUpId: 'f2', requestId: 'r1', ref: 'SIA-2026-000001', type: 'check_in' as const };
    const cancelled = followUpEntry('follow_up.cancelled', { ...base, actorId: 'u1', outcome: 'cancelled_by_staff' });
    expect(cancelled).toMatchObject({ actorId: 'u1', outcome: 'success' });
    expect(cancelled).not.toHaveProperty('actorRoles');
    expect(followUpEntry('follow_up.failed', { ...base, actorId: 'system', outcome: 'error' }).outcome).toBe('failure');
  });
});
