import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { FieldEncryptionService } from './field-encryption.service.js';

const withKey = (byte: number) =>
  new FieldEncryptionService({
    get: () => Buffer.alloc(32, byte).toString('base64'),
  } as unknown as ConfigService<Env, true>);

describe('FieldEncryptionService', () => {
  const service = withKey(1);

  it('round-trips text, including non-ASCII', () => {
    const text = 'Harcèlement depuis septembre — besoin d’aide 🙏';
    expect(service.decrypt(service.encrypt(text))).toBe(text);
  });

  it('never stores the plaintext and uses a fresh IV each time', () => {
    const a = service.encrypt('same secret');
    const b = service.encrypt('same secret');
    expect(a).toMatch(/^v1:/);
    expect(a).not.toContain('same secret');
    expect(a).not.toBe(b);
  });

  it('fails with another key', () => {
    expect(() => withKey(2).decrypt(service.encrypt('secret'))).toThrow();
  });

  it('binds the value to its context', () => {
    const stored = service.encrypt('secret', 'request:1');
    expect(service.decrypt(stored, 'request:1')).toBe('secret');
    expect(() => service.decrypt(stored, 'request:2')).toThrow();
  });

  it('detects tampering', () => {
    const [v, iv, tag, data] = service.encrypt('secret').split(':');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() => service.decrypt([v, iv, tag, flipped.toString('base64')].join(':'))).toThrow();
  });
});
