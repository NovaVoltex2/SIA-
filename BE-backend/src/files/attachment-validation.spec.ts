import { contentMatches, rejectionReason, sanitizeFilename } from './attachment-validation.js';
import { uploadUrlSchema } from './files.schemas.js';
import { MAX_ATTACHMENT_BYTES } from './files.types.js';

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));

const PDF = bytes('%PDF-1.7\n%some content');
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'rest of the image....');
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF..........');
const DOCX = bytes([0x50, 0x4b, 0x03, 0x04], 'word/document.xml.....');
const HEIC = bytes([0, 0, 0, 0x18], 'ftypheic', [0, 0, 0, 0], 'mif1heic');
const HEIF_GENERIC = bytes([0, 0, 0, 0x18], 'ftypmif1', [0, 0, 0, 0], 'mif1heic');
const TEXT = bytes('Bonjour, voici ma lettre de réclamation.');

describe('uploadUrlSchema', () => {
  const valid = { filename: 'bail.pdf', contentType: 'application/pdf', size: 1234 };

  it('accepts an allowed type within the size limit', () => {
    expect(uploadUrlSchema.safeParse(valid).success).toBe(true);
    expect(uploadUrlSchema.safeParse({ ...valid, size: MAX_ATTACHMENT_BYTES }).success).toBe(true);
  });

  it('refuses types outside the allow-list, including parameters and case variants', () => {
    for (const contentType of ['text/html', 'application/x-msdownload', 'image/svg+xml', 'text/plain; charset=utf-8', 'APPLICATION/PDF']) {
      expect(uploadUrlSchema.safeParse({ ...valid, contentType }).success).toBe(false);
    }
  });

  it('refuses empty, oversized and fractional sizes', () => {
    for (const size of [0, -1, MAX_ATTACHMENT_BYTES + 1, 1.5]) {
      expect(uploadUrlSchema.safeParse({ ...valid, size }).success).toBe(false);
    }
  });

  it('refuses unknown fields and an empty name', () => {
    expect(uploadUrlSchema.safeParse({ ...valid, key: 'requests/x' }).success).toBe(false);
    expect(uploadUrlSchema.safeParse({ ...valid, filename: '   ' }).success).toBe(false);
  });
});

describe('sanitizeFilename', () => {
  it('keeps ordinary names, accents included', () => {
    expect(sanitizeFilename('Contrat de bail – été 2026.pdf')).toBe('Contrat de bail – été 2026.pdf');
  });

  it('keeps only the last path segment', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('C:\\Users\\me\\lettre.docx')).toBe('lettre.docx');
  });

  it('removes control and bidi-override characters, and leading dots', () => {
    const rlo = String.fromCharCode(0x202e);
    expect(sanitizeFilename(`invoice${rlo}fdp.exe`)).toBe('invoicefdp.exe');
    expect(sanitizeFilename(`a${String.fromCharCode(0)}b\nc.txt`)).toBe('ab c.txt');
    expect(sanitizeFilename('.hidden')).toBe('hidden');
  });

  it('falls back to a neutral name when nothing is left', () => {
    expect(sanitizeFilename('///')).toBe('attachment');
    expect(sanitizeFilename('...')).toBe('attachment');
  });

  it('shortens long names but keeps the extension', () => {
    const name = sanitizeFilename(`${'a'.repeat(300)}.pdf`);
    expect(name).toHaveLength(200);
    expect(name.endsWith('.pdf')).toBe(true);
  });
});

describe('contentMatches', () => {
  it('recognises each allowed type from its first bytes', () => {
    expect(contentMatches('application/pdf', PDF)).toBe(true);
    expect(contentMatches('image/png', PNG)).toBe(true);
    expect(contentMatches('image/jpeg', JPEG)).toBe(true);
    expect(contentMatches('image/heic', HEIC)).toBe(true);
    expect(contentMatches('image/heic', HEIF_GENERIC)).toBe(true);
    expect(contentMatches('application/vnd.openxmlformats-officedocument.wordprocessingml.document', DOCX)).toBe(true);
    expect(contentMatches('text/plain', TEXT)).toBe(true);
  });

  it('refuses content disguised as another type', () => {
    expect(contentMatches('application/pdf', bytes('<html><script>alert(1)</script>'))).toBe(false);
    expect(contentMatches('image/png', JPEG)).toBe(false);
    expect(contentMatches('text/plain', PDF)).toBe(false);
    expect(contentMatches('text/plain', bytes('MZ', [0, 0, 1]))).toBe(false);
    expect(contentMatches('application/vnd.openxmlformats-officedocument.wordprocessingml.document', PDF)).toBe(false);
  });
});

describe('rejectionReason', () => {
  const declared = { contentType: 'application/pdf' as const, size: PDF.length };

  it('accepts an object matching what was declared', () => {
    expect(rejectionReason(declared, { size: PDF.length, contentType: 'application/pdf' }, PDF)).toBeNull();
  });

  it('ignores content-type parameters and case on the stored object', () => {
    const text = { contentType: 'text/plain' as const, size: TEXT.length };
    expect(rejectionReason(text, { size: TEXT.length, contentType: 'Text/Plain; charset=utf-8' }, TEXT)).toBeNull();
  });

  it('rejects a size mismatch, an oversized file, a type mismatch and disguised content', () => {
    expect(rejectionReason(declared, { size: PDF.length + 1, contentType: 'application/pdf' }, PDF)).toMatch(/size does not match/);
    expect(rejectionReason(declared, { size: MAX_ATTACHMENT_BYTES + 1, contentType: 'application/pdf' }, PDF)).toMatch(/larger/);
    expect(rejectionReason(declared, { size: PDF.length, contentType: 'text/html' }, PDF)).toMatch(/type does not match/);
    expect(rejectionReason(declared, { size: PDF.length, contentType: 'application/pdf' }, PNG)).toMatch(/content does not match/);
  });
});
