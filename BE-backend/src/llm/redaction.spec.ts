import { redactPii, redactedAnything } from './redaction.js';

describe('redactPii', () => {
  it('removes emails', () => {
    const result = redactPii('Write to me at jane.doe+sia@ubuea.cm please');
    expect(result.text).toBe('Write to me at [EMAIL] please');
    expect(result.counts.email).toBe(1);
  });

  it.each([
    '+237 6 70 12 34 56',
    '+237670123456',
    '00237 670-12-34-56',
    '237 699 88 77 66',
    '(237) 655.44.33.22',
    '670 12 34 56',
    '699887766',
    '222 33 44 55',
    '+33 6 12 34 56 78',
    '+1 (415) 555-0100',
  ])('removes the phone number %s', (phone) => {
    const result = redactPii(`Call ${phone} tonight`);
    expect(result.text).toBe('Call [PHONE] tonight');
    expect(result.counts.phone).toBe(1);
  });

  it('keeps ordinary numbers: years, amounts, room numbers', () => {
    const text = 'In 2026 I paid 50000 FCFA for room 12 in block 3';
    expect(redactPii(text).text).toBe(text);
  });

  it('removes matricules, coded or after the word', () => {
    expect(redactPii('My matricule is SC20A123.').text).toBe('My matricule is [MATRICULE].');
    expect(redactPii('student id: UB/2021/9921 and FE19P0456').text).toBe(
      'student id: [MATRICULE] and [MATRICULE]',
    );
  });

  it('removes names after cue phrases and titles, in English and French', () => {
    expect(redactPii('Hello, my name is Brenda Ngono Ateba and I need help').text).toBe(
      'Hello, my name is [NAME] and I need help',
    );
    expect(redactPii("Bonjour, je m'appelle Éloïse Mbappé-Lottin").text).toBe("Bonjour, je m'appelle [NAME]");
    expect(redactPii('Dr. Fon keeps asking me for money').text).toBe('Dr. [NAME] keeps asking me for money');
  });

  it('does not take ordinary words after a cue for names', () => {
    expect(redactPii('This is Urgent, please').text).toBe('This is Urgent, please');
  });

  it('removes known names anywhere, whole words only', () => {
    const result = redactPii('Brenda here. brenda needs help with Brendan', { knownNames: ['Brenda Ngono'] });
    expect(result.text).toBe('[NAME] here. [NAME] needs help with Brendan');
  });

  it('reports whether anything was found', () => {
    expect(redactedAnything(redactPii('nothing personal here'))).toBe(false);
    expect(redactedAnything(redactPii('mail a@b.cm'))).toBe(true);
  });
});
