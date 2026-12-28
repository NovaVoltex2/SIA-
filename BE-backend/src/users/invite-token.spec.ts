import {
  generateInviteToken,
  hashInviteSecret,
  inviteExpiry,
  inviteLink,
  inviteSecretMatches,
  isInviteExpired,
  parseInviteToken,
} from './invite-token.js';

const ID = '0123456789abcdef01234567';

describe('invite tokens', () => {
  it('generates a fresh `<id>.<secret>` token and stores only the secret hash', () => {
    const a = generateInviteToken(ID);
    const b = generateInviteToken(ID);
    expect(a.token).not.toBe(b.token);
    const parsed = parseInviteToken(a.token)!;
    expect(parsed.inviteId).toBe(ID);
    expect(parsed.secret).toHaveLength(43);
    expect(a.tokenHash).toBe(hashInviteSecret(parsed.secret));
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.tokenHash).not.toContain(parsed.secret);
  });

  it('matches the right secret only', () => {
    const { token, tokenHash } = generateInviteToken(ID);
    const { secret } = parseInviteToken(token)!;
    expect(inviteSecretMatches(secret, tokenHash)).toBe(true);
    const other = parseInviteToken(generateInviteToken(ID).token)!.secret;
    expect(inviteSecretMatches(other, tokenHash)).toBe(false);
    expect(inviteSecretMatches(secret, 'abcd')).toBe(false); // wrong length: no throw
  });

  it('refuses anything not shaped like a token', () => {
    expect(parseInviteToken('')).toBeNull();
    expect(parseInviteToken(ID)).toBeNull();
    expect(parseInviteToken(`${ID}.short`)).toBeNull();
    expect(parseInviteToken(`not-an-id.${'a'.repeat(43)}`)).toBeNull();
    expect(parseInviteToken(`${ID}.${'a'.repeat(43)}x`)).toBeNull();
  });

  it('expires after the TTL, at the instant included', () => {
    const now = new Date('2026-12-19T10:00:00Z');
    const expiresAt = inviteExpiry(now, 72);
    expect(expiresAt.toISOString()).toBe('2026-12-22T10:00:00.000Z');
    expect(isInviteExpired({ expiresAt }, new Date('2026-12-22T09:59:59Z'))).toBe(false);
    expect(isInviteExpired({ expiresAt }, expiresAt)).toBe(true);
    expect(isInviteExpired({ expiresAt }, new Date('2026-12-23T00:00:00Z'))).toBe(true);
  });

  it('builds the accept link under the web app, with or without a trailing slash', () => {
    expect(inviteLink('https://sia.example.edu', 'a.b')).toBe('https://sia.example.edu/invite/accept?token=a.b');
    expect(inviteLink('https://sia.example.edu/app/', 'a.b')).toBe(
      'https://sia.example.edu/app/invite/accept?token=a.b',
    );
  });
});
