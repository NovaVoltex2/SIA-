import { messageEvent, receiptEvent, SIA_NUMBER, TINY_PNG } from '../../../test/fixtures/wuzapi.js';
import { parseWuzapiEvent, payloadToken, verifyWuzapiSignature, wuzapiSignature } from './wuzapi-webhook.js';

const KEY = 'k'.repeat(40);
const STUDENT = '237677123456';

describe('verifyWuzapiSignature', () => {
  const body = Buffer.from(JSON.stringify(messageEvent({ from: STUDENT, text: 'hello' })));

  it('accepts hex HMAC-SHA256 of the raw body, in either case', () => {
    const signature = wuzapiSignature(KEY, body);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyWuzapiSignature(KEY, body, signature)).toBe(true);
    expect(verifyWuzapiSignature(KEY, body, signature.toUpperCase())).toBe(true);
  });

  it('refuses a missing, malformed or wrong signature, another key, or a changed body', () => {
    const signature = wuzapiSignature(KEY, body);
    expect(verifyWuzapiSignature(KEY, body, undefined)).toBe(false);
    expect(verifyWuzapiSignature(KEY, body, '')).toBe(false);
    expect(verifyWuzapiSignature(KEY, body, 'zz')).toBe(false);
    expect(verifyWuzapiSignature(KEY, body, `sha256=${signature}`)).toBe(false);
    expect(verifyWuzapiSignature(KEY, body, [signature])).toBe(false);
    expect(verifyWuzapiSignature('x'.repeat(40), body, signature)).toBe(false);
    expect(verifyWuzapiSignature(KEY, Buffer.concat([body, Buffer.from(' ')]), signature)).toBe(false);
    expect(verifyWuzapiSignature(KEY, undefined, signature)).toBe(false);
  });
});

describe('parseWuzapiEvent', () => {
  it('turns a text message into an inbound message keyed on the phone', () => {
    const event = parseWuzapiEvent(messageEvent({ from: STUDENT, text: 'Bonjour', id: 'ABC' }));
    expect(event).toMatchObject({
      kind: 'message',
      message: {
        messageId: 'ABC',
        waId: STUDENT,
        replyTo: `${STUDENT}@s.whatsapp.net`,
        senderJid: `${STUDENT}@s.whatsapp.net`,
        text: 'Bonjour',
      },
    });
  });

  it('reads the phone from SenderAlt when WhatsApp addresses the chat by LID', () => {
    const event = parseWuzapiEvent(messageEvent({ from: STUDENT, text: 'hi', lid: '98765432101234' }));
    expect(event).toMatchObject({ kind: 'message', message: { waId: STUDENT, replyTo: '98765432101234@lid' } });
  });

  it('reads extended text and media captions, and decodes base64 media', () => {
    const extended = messageEvent({ from: STUDENT });
    (extended.event as { Message: unknown }).Message = { extendedTextMessage: { text: 'with a link' } };
    expect(parseWuzapiEvent(extended)).toMatchObject({ message: { text: 'with a link' } });

    const image = parseWuzapiEvent(
      messageEvent({ from: STUDENT, text: 'my card', media: { base64: TINY_PNG.toString('base64'), mimeType: 'image/png' } }),
    );
    expect(image.kind).toBe('message');
    if (image.kind !== 'message') return;
    expect(image.message.text).toBe('my card');
    expect(image.message.media?.data.equals(TINY_PNG)).toBe(true);
    expect(image.message.media?.contentType).toBe('image/png');
  });

  it.each([
    ['own messages', messageEvent({ from: SIA_NUMBER, text: 'x', isFromMe: true }), 'from_me'],
    ['groups', messageEvent({ from: STUDENT, text: 'x', chat: '120363025246125486@g.us' }), 'group'],
    ['status updates', messageEvent({ from: STUDENT, text: 'x', chat: 'status@broadcast' }), 'broadcast'],
    ['channels', messageEvent({ from: STUDENT, text: 'x', chat: '120363@newsletter' }), 'newsletter'],
    ['empty messages', messageEvent({ from: STUDENT, text: '   ' }), 'empty'],
    ['other event types', { type: 'Presence', event: {}, state: 'online' }, 'unsupported_event'],
    ['QR events', { type: 'QR', qrCodeBase64: 'data:image/png;base64,xx' }, 'unsupported_event'],
    ['bodies without an id', { type: 'Message', event: { Info: { Chat: 'x@s.whatsapp.net' } } }, 'malformed'],
    ['non-objects', 'hello', 'malformed'],
  ])('drops %s', (_label, body, reason) => {
    expect(parseWuzapiEvent(body)).toEqual({ kind: 'ignored', reason });
  });

  it('maps read and delivered receipts, and ignores ReadSelf', () => {
    expect(parseWuzapiEvent(receiptEvent(['A', 'B'], 'Read', STUDENT))).toMatchObject({
      kind: 'receipt',
      receipt: { messageIds: ['A', 'B'], state: 'read' },
    });
    expect(parseWuzapiEvent(receiptEvent(['A'], 'Delivered', STUDENT))).toMatchObject({
      receipt: { state: 'delivered' },
    });
    expect(parseWuzapiEvent(receiptEvent(['A'], 'ReadSelf', STUDENT)).kind).toBe('ignored');
  });

  it('exposes a payload token only when present', () => {
    expect(payloadToken({ type: 'Message', token: 't' })).toBe('t');
    expect(payloadToken(messageEvent({ from: STUDENT, text: 'x' }))).toBeUndefined();
  });
});
