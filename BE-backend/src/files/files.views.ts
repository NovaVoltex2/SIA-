import type { Attachment } from './files.types.js';

/**
 * What each audience sees of an attachment. Controllers return these, never the raw records:
 * the object key and the uploader stay internal.
 */

/** The student's own attachment, with its status (and why it was refused). */
export function studentAttachmentView(attachment: Attachment) {
  return {
    id: attachment.id,
    filename: attachment.filename,
    contentType: attachment.contentType,
    size: attachment.size,
    status: attachment.status,
    ...(attachment.rejectedReason && { rejectedReason: attachment.rejectedReason }),
    createdAt: attachment.createdAt,
    ...(attachment.readyAt && { readyAt: attachment.readyAt }),
  };
}

/** Staff (provider, triage) see ready files only. */
export function staffAttachmentView(attachment: Attachment) {
  return {
    id: attachment.id,
    filename: attachment.filename,
    contentType: attachment.contentType,
    size: attachment.size,
    uploadedAt: attachment.readyAt ?? attachment.createdAt,
  };
}

export function downloadView(url: string, expiresAt: Date) {
  return { url, method: 'GET' as const, expiresAt };
}
