import { parseConsentReply } from './agent.service.js';

describe('parseConsentReply (WhatsApp consent by text)', () => {
  it('accepts YES / OUI, with the service number when several were offered', () => {
    expect(parseConsentReply('YES', 1)).toEqual({ decision: 'accept', choice: 1, language: 'en' });
    expect(parseConsentReply('yes 2', 3)).toEqual({ decision: 'accept', choice: 2, language: 'en' });
    expect(parseConsentReply(' Oui, 1 ', 2)).toEqual({ decision: 'accept', choice: 1, language: 'fr' });
  });

  it('asks again (choice null) for YES without a number among several, or an unknown number', () => {
    expect(parseConsentReply('YES', 2)).toMatchObject({ decision: 'accept', choice: null });
    expect(parseConsentReply('yes 4', 2)).toMatchObject({ decision: 'accept', choice: null });
  });

  it('declines with NO / NON', () => {
    expect(parseConsentReply('no', 2)).toEqual({ decision: 'decline', choice: null, language: 'en' });
    expect(parseConsentReply('Non.', 1)).toEqual({ decision: 'decline', choice: null, language: 'fr' });
  });

  it('treats anything else as a new message', () => {
    expect(parseConsentReply('yes but what about my fees?', 1)).toBeNull();
    expect(parseConsentReply('nothing happened', 1)).toBeNull();
  });
});
