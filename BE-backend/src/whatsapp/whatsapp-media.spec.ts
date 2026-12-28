import { TINY_PNG } from '../../test/fixtures/wuzapi.js';
import { classifyMedia } from './whatsapp-media.js';
import { MAX_WHATSAPP_MEDIA_BYTES } from './whatsapp.types.js';

describe('classifyMedia', () => {
  it('accepts an image by its bytes, whatever the declared type says', () => {
    expect(classifyMedia({ data: TINY_PNG, contentType: 'image/png' })).toEqual({ accepted: true, contentType: 'image/png' });
    expect(classifyMedia({ data: TINY_PNG, contentType: 'application/octet-stream' })).toEqual({
      accepted: true,
      contentType: 'image/png',
    });
  });

  it('accepts a PDF and a .docx sniffed as zip', () => {
    expect(classifyMedia({ data: Buffer.from('%PDF-1.7\n...'), contentType: 'application/pdf' })).toMatchObject({
      accepted: true,
      contentType: 'application/pdf',
    });
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    expect(classifyMedia({ data: zip, contentType: 'application/zip', fileName: 'cv.docx' })).toMatchObject({
      accepted: true,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  });

  it('refuses other types, disguised content and oversized files', () => {
    expect(classifyMedia({ data: Buffer.from('OggS\0\0'), contentType: 'audio/ogg' }).accepted).toBe(false);
    expect(classifyMedia({ data: Buffer.from('<html><script>'), contentType: 'application/pdf' }).accepted).toBe(false);
    expect(classifyMedia({ data: Buffer.from([0x50, 0x4b, 0x03, 0x04]), contentType: 'application/zip' }).accepted).toBe(
      false,
    );
    expect(classifyMedia({ data: Buffer.alloc(MAX_WHATSAPP_MEDIA_BYTES + 1), contentType: 'image/png' })).toEqual({
      accepted: false,
      reason: 'The file is larger than the size limit',
    });
  });
});
