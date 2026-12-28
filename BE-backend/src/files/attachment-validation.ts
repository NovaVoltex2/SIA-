import { detectContentType } from '@nestjs/storage';
import { MAX_ATTACHMENT_BYTES, type AttachmentContentType } from './files.types.js';

const MAX_FILENAME_LENGTH = 200;

/**
 * C0/C1 controls, and bidirectional marks and overrides that can disguise an extension
 * (`exe.pdf` shown as `fdp.exe`). Tested by code point to keep invisible characters out of the source.
 */
function isUnsafe(code: number) {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}
const stripUnsafe = (text: string) =>
  Array.from(text)
    .filter((char) => !isUnsafe(char.codePointAt(0)!))
    .join('');

/** `Text/Plain; charset=utf-8` is `text/plain`. */
const essence = (type: string) => type.split(';')[0].trim().toLowerCase();

/**
 * A display name safe to store and to send back in `Content-Disposition`: the last path
 * segment only, no control or bidirectional-override characters, whitespace collapsed,
 * at most 200 characters (keeping the extension). Never used in an object key.
 */
export function sanitizeFilename(input: string): string {
  const base = input.normalize('NFC').split(/[/\\]/).pop() ?? '';
  const cleaned = stripUnsafe(base.replace(/\s+/g, ' '))
    .trim()
    .replace(/^\.+/, '');
  if (!cleaned) return 'attachment';
  if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, MAX_FILENAME_LENGTH - extension.length).trimEnd() + extension;
}

const startsWith = (bytes: Uint8Array, prefix: number[], offset = 0) =>
  bytes.length >= offset + prefix.length && prefix.every((byte, i) => bytes[offset + i] === byte);
const ascii = (text: string) => Array.from(Buffer.from(text, 'latin1'));

/** Whether the file's first bytes look like `type`, so a declared PDF can't carry HTML. */
export function contentMatches(type: AttachmentContentType, head: Uint8Array): boolean {
  const detected = detectContentType(head);
  switch (type) {
    case 'application/pdf':
    case 'image/jpeg':
    case 'image/png':
    case 'image/webp':
      return detected === type;
    case 'image/heic': {
      if (detected === 'image/heic') return true;
      // Generic HEIF brands, used by some phones for HEIC photos.
      const brand = String.fromCharCode(...head.subarray(8, 12));
      return startsWith(head, ascii('ftyp'), 4) && ['mif1', 'msf1', 'heif'].includes(brand);
    }
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      // A ZIP archive (local file header).
      return startsWith(head, [0x50, 0x4b, 0x03, 0x04]);
    case 'text/plain':
      return detected === undefined && !head.includes(0);
  }
}

export interface DeclaredUpload {
  contentType: AttachmentContentType;
  size: number;
}

export interface StoredObject {
  size: number;
  contentType: string;
}

/**
 * Checks the uploaded object against what the student declared when asking for the upload URL.
 * Returns why it is refused (fixed wording, safe to show), or null when it is acceptable.
 */
export function rejectionReason(
  declared: DeclaredUpload,
  stored: StoredObject,
  head: Uint8Array,
): string | null {
  if (stored.size > MAX_ATTACHMENT_BYTES) return 'The file is larger than the size limit';
  if (stored.size !== declared.size) return 'The file size does not match the declared size';
  if (essence(stored.contentType) !== declared.contentType) {
    return 'The file type does not match the declared type';
  }
  if (!contentMatches(declared.contentType, head)) {
    return 'The file content does not match the declared type';
  }
  return null;
}
