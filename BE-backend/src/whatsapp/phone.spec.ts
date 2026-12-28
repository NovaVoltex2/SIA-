import { isBroadcastJid, isGroupJid, maskPhone, normalizePhone, parseJid, phoneFromJid } from './phone.js';

describe('normalizePhone (Cameroon +237 first)', () => {
  it.each([
    ['+237 6 77 12 34 56', '237677123456'],
    ['+237677123456', '237677123456'],
    ['00237677123456', '237677123456'],
    ['237677123456', '237677123456'],
    ['677123456', '237677123456'],
    ['6 77-12-34-56', '237677123456'],
    ['(+237) 677.12.34.56', '237677123456'],
    ['222 23 45 67', '237222234567'], // Yaoundé landline
    ['+33 6 12 34 56 78', '33612345678'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    [''],
    ['abc'],
    ['67712345'], // 8 digits
    ['+237 577 12 34 56'], // Cameroon numbers start with 6 or 2
    ['+237 6771234567'], // 10 national digits
    ['0677123456'], // trunk 0 isn't used in Cameroon
    ['+0123456789'],
    ['+1234567890123456'], // over 15 digits
    ['677123456; drop'],
  ])('rejects %j', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe('JIDs', () => {
  it('reads the phone from a person JID, with or without a device', () => {
    expect(phoneFromJid('237677123456@s.whatsapp.net')).toBe('237677123456');
    expect(phoneFromJid('237677123456:12@s.whatsapp.net')).toBe('237677123456');
    expect(phoneFromJid('237677123456@c.us')).toBe('237677123456');
  });

  it('has no phone for groups, broadcasts, LIDs and garbage', () => {
    expect(phoneFromJid('120363025246125486@g.us')).toBeNull();
    expect(phoneFromJid('status@broadcast')).toBeNull();
    expect(phoneFromJid('123456789012345@lid')).toBeNull();
    expect(phoneFromJid('not-a-jid')).toBeNull();
    expect(phoneFromJid(undefined)).toBeNull();
  });

  it('classifies chats', () => {
    expect(isGroupJid('1203@g.us')).toBe(true);
    expect(isBroadcastJid('status@broadcast')).toBe(true);
    expect(isGroupJid('237677123456@s.whatsapp.net')).toBe(false);
    expect(parseJid('1234.0:5@lid')).toEqual({ user: '1234', server: 'lid' });
  });

  it('masks numbers for logs', () => {
    expect(maskPhone('237677123456')).toBe('2376•••••456');
    expect(maskPhone('lid:123')).toBe('lid:•••');
  });
});
