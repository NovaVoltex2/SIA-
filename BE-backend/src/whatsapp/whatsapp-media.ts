import { detectContentType } from '@nestjs/storage';
import { contentMatches } from '../files/attachment-validation.js';
import type { AttachmentContentType } from '../files/files.types.js';
import { MAX_WHATSAPP_MEDIA_BYTES, WHATSAPP_MEDIA_TYPES, type InboundMedia } from './whatsapp.types.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const essence = (type: string) => type.split(';')[0].trim().toLowerCase();
const allowed = (type: string): type is AttachmentContentType =>
  (WHATSAPP_MEDIA_TYPES as readonly string[]).includes(type);

/**
 * Decides what a file from WhatsApp is, from its bytes first: the gateway's `mimeType` is a
 * hint (WuzAPI sniffs with Go's DetectContentType, which calls a .docx `application/zip`).
 * Same allow-list, size limit and content check as request attachments (src/files).
 */
export function classifyMedia(
  media: InboundMedia,
): { accepted: true; contentType: AttachmentContentType } | { accepted: false; reason: string } {
  if (media.data.length > MAX_WHATSAPP_MEDIA_BYTES) {
    return { accepted: false, reason: 'The file is larger than the size limit' };
  }
  const head = media.data.subarray(0, 512);
  const detected = detectContentType(head);
  const declared = essence(media.contentType);
  const isDocxName = /\.docx$/i.test(media.fileName ?? '');

  let candidate: string | undefined;
  if (detected && allowed(detected)) candidate = detected;
  else if (declared === DOCX || ((declared === 'application/zip' || detected === 'application/zip') && isDocxName)) {
    candidate = DOCX;
  } else if (allowed(declared)) candidate = declared;

  if (!candidate || !allowed(candidate)) {
    return { accepted: false, reason: 'This file type is not accepted' };
  }
  if (!contentMatches(candidate, head)) {
    return { accepted: false, reason: 'The file content does not match its type' };
  }
  return { accepted: true, contentType: candidate };
}
