/**
 * Files: attachments on assistance requests, stored in S3 (the `documents` disk). The browser
 * uploads straight to S3 with a presigned PUT, then confirms; the API checks the object and only
 * then marks it `ready`. Downloads are short-lived presigned GET URLs, issued after an
 * authorization check.
 */

/** The content types a student may attach. Anything else is refused before an upload URL is signed. */
export const ATTACHMENT_CONTENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
] as const;
export type AttachmentContentType = (typeof ATTACHMENT_CONTENT_TYPES)[number];

/** 10 MiB per file. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Attachments a request may hold (ready ones, plus uploads still in progress). */
export const MAX_ATTACHMENTS_PER_REQUEST = 10;
/** How long a presigned upload URL works. */
export const UPLOAD_URL_TTL_MS = 10 * 60 * 1000;
/** A pending upload older than this no longer counts toward the per-request limit. */
export const PENDING_UPLOAD_TTL_MS = 60 * 60 * 1000;
/** How long a presigned download URL works: just long enough to start the download. */
export const DOWNLOAD_URL_TTL_MS = 5 * 60 * 1000;
/** Stale pending uploads expired per cleanup run (the job runs every 10 minutes). */
export const EXPIRE_BATCH_SIZE = 200;
/** Leading bytes read at confirm time to check the content matches the declared type. */
export const SNIFF_LENGTH = 512;

export const ATTACHMENT_STATUSES = [
  'pending', // upload URL issued, not confirmed yet
  'ready', // confirmed and checked: may be downloaded
  'rejected', // the uploaded object didn't match what was declared; the object was deleted
  'deleted', // removed by the student; the object was deleted
  'expired', // never confirmed within FILES_PENDING_TTL_HOURS; the object (if any) was deleted
] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

export interface Attachment {
  id: string;
  requestId: string;
  /** The request's reference, for building keys and events. */
  ref: string;
  /** User id of the student who uploaded it. */
  uploadedBy: string;
  /** Server-generated (`requests/<ref>/<uuid>`); never derived from the client's file name. */
  objectKey: string;
  /** Sanitised; decrypted on read (stored encrypted, bound to the object key). */
  filename: string;
  contentType: AttachmentContentType;
  /** Bytes, as declared when the upload URL was issued (and checked at confirm). */
  size: number;
  status: AttachmentStatus;
  /** Why the upload was rejected. Fixed wording, never file content. */
  rejectedReason?: string;
  readyAt?: Date;
  deletedAt?: Date;
  expiredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Events (EventEmitter2) for the audit log and notifications. Ids only: listeners load what
 * they may show.
 */
export const FileEvents = {
  attachmentUploaded: 'attachment.uploaded',
  attachmentRejected: 'attachment.rejected',
  attachmentDeleted: 'attachment.deleted',
  attachmentDownloaded: 'attachment.downloaded',
  /** A pending upload never confirmed in time (worker cleanup; actor `system`). */
  attachmentExpired: 'attachment.expired',
} as const;

export interface AttachmentEventPayload {
  attachmentId: string;
  requestId: string;
  ref: string;
  /** Who caused it (user id), or `system` for the worker's cleanup. */
  actorId: string;
}
