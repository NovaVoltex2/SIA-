import { generateLinkCode, hashLinkCode, linkCodeKey, looksLikeLinkCommand, parseLinkCommand } from './link-code.js';

describe('link codes', () => {
  it('draws 6-digit codes, leading zeros kept', () => {
    const codes = Array.from({ length: 200 }, generateLinkCode);
    expect(codes.every((code) => /^\d{6}$/.test(code))).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(190);
  });

  it('hashes with a key: same code, same key → same hash; another key → another hash', () => {
    const key = linkCodeKey(Buffer.alloc(32, 1).toString('base64'));
    const other = linkCodeKey(Buffer.alloc(32, 2).toString('base64'));
    expect(hashLinkCode(key, '123456')).toBe(hashLinkCode(key, '123456'));
    expect(hashLinkCode(key, '123456')).not.toBe(hashLinkCode(key, '123457'));
    expect(hashLinkCode(key, '123456')).not.toBe(hashLinkCode(other, '123456'));
    expect(hashLinkCode(key, '123456')).not.toContain('123456');
  });

  it.each([
    ['LINK 123456', '123456'],
    ['link 123456', '123456'],
    ['  Link: 042917 ', '042917'],
    ['LIER 123 456', '123456'],
    ['lier #123456', '123456'],
    ['LINK123456', '123456'],
  ])('parses %j', (text, code) => {
    expect(parseLinkCommand(text)).toBe(code);
  });

  it.each([['LINK 12345'], ['LINK 1234567'], ['please LINK 123456'], ['123456'], ['LINK abcdef'], ['linked 123456']])(
    'refuses %j',
    (text) => {
      expect(parseLinkCommand(text)).toBeNull();
    },
  );

  it('spots malformed attempts', () => {
    expect(looksLikeLinkCommand('LINK 12345')).toBe(true);
    expect(looksLikeLinkCommand('lier')).toBe(true);
    expect(looksLikeLinkCommand('linked')).toBe(false);
    expect(looksLikeLinkCommand('hello')).toBe(false);
  });
});
